/**
 * Compares assignment strategies on the same simulated traffic.
 *
 * For every run: empty the database, start the simulated channels (in this process), seed the
 * demo property, start the BUILT API and worker as separate processes with the strategy's
 * settings, replay the simulator plan, wait until every event is decided, count with SQL.
 *
 * Usage: DATABASE_URL=… REDIS_URL=… npm run measure     (writes docs/measurements.md)
 * Smaller runs: MEASURE_SEEDS=1 MEASURE_DAYS=1 MEASURE_DAY_SECONDS=2 MEASURE_TABLES=main
 *               MEASURE_OUT=/tmp/m.md npm run measure
 */
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ChildProcess, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { Queue } from 'bullmq';
import { Pool } from 'pg';
import { INVENTORY_PUSH_QUEUE, bullConnection, eventQueueName } from '@app/booking';
import {
  ChannelViewsService,
  DEFAULT_SCENARIO,
  ScenarioConfig,
  generateEvents,
  sendAll,
} from '@app/simulation';
import { AppModule as SimulatorModule } from '../../apps/ota-simulator/src/app.module';

interface Strategy {
  name: string;
  upgradeSteps: number;
  /** Mode B channels stop selling a type at this many free rooms (last room protection). */
  modeBKeepFree: number;
}

interface Scenario {
  name: string;
  cfg: Partial<ScenarioConfig>;
}

interface Run {
  scenario: Scenario;
  strategy: Strategy;
  sync: boolean;
  daySeconds: number;
  days: number;
}

interface RunResult {
  sold: number;
  conflicts: number;
  upgraded: number;
  refused: number;
  closedByView: number;
}

const UNPROTECTED: Strategy = { name: 'unprotected', upgradeSteps: 0, modeBKeepFree: 0 };
const REASSIGN: Strategy = { name: 'reassign', upgradeSteps: 1, modeBKeepFree: 0 };
const LAST_ROOM: Strategy = { name: 'reassign + last room', upgradeSteps: 1, modeBKeepFree: 1 };

const BUSY: Scenario = { name: 'busy, even demand', cfg: { bookingsPerDay: 35 } };
const VERY_BUSY: Scenario = { name: 'very busy, even demand', cfg: { bookingsPerDay: 50 } };
const STANDARD_HEAVY: Scenario = {
  name: 'busy, Standard-heavy demand',
  cfg: {
    bookingsPerDay: 35,
    roomTypes: [
      { name: 'Standard', weight: 70 },
      { name: 'Deluxe', weight: 20 },
      { name: 'Suite', weight: 10 },
    ],
  },
};

const env = process.env;
const SEEDS = (env.MEASURE_SEEDS ?? '1,2,3,4,5').split(',').map(Number);
const DAYS = Number(env.MEASURE_DAYS ?? 3);
const DAY_SECONDS = Number(env.MEASURE_DAY_SECONDS ?? 6);
/** The slow day for the speed table: 10× longer than the main runs. */
const SLOW_DAY_SECONDS = Number(env.MEASURE_SLOW_DAY_SECONDS ?? 60);
const TABLES = (env.MEASURE_TABLES ?? 'main,sync,speed').split(',');
const OUT = env.MEASURE_OUT ?? join(process.cwd(), 'docs', 'measurements.md');

const DIST = join(process.cwd(), 'dist', 'apps');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text: string) => process.stdout.write(`${text}\n`);

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Runs a built app; resolves once `ready` appears in its output. */
function startApp(
  app: string,
  args: string[],
  extraEnv: Record<string, string>,
  ready: string,
): Promise<ChildProcess> {
  const child = spawn('node', [join(DIST, app, 'main'), ...args], {
    env: { ...env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${app} did not start:\n${output}`)), 20000);
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(ready)) {
        clearTimeout(timer);
        resolve(child);
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!output.includes(ready)) {
        reject(new Error(`${app} exited with ${code}:\n${output}`));
      }
    });
  });
}

/** Runs a built CLI command to the end. */
async function cli(args: string[], extraEnv: Record<string, string> = {}): Promise<void> {
  const child = spawn('node', [join(DIST, 'room-sync-cli', 'main'), ...args], {
    env: { ...env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (c: Buffer) => (output += c.toString()));
  child.stderr.on('data', (c: Buffer) => (output += c.toString()));
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  if (code !== 0) {
    throw new Error(`cli ${args.join(' ')} exited with ${code}:\n${output}`);
  }
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) {
    return;
  }
  const exited = new Promise((resolve) => child.on('exit', resolve));
  child.kill('SIGTERM');
  await exited;
}

/** Jobs left in Redis would point at truncated rows in the next run. */
async function emptyQueues(): Promise<void> {
  const connection = bullConnection(env.REDIS_URL ?? '');
  for (const name of [eventQueueName('1'), INVENTORY_PUSH_QUEUE]) {
    const queue = new Queue(name, { connection });
    await queue.obliterate({ force: true });
    await queue.close();
  }
}

async function waitIdle(pool: Pool): Promise<void> {
  for (let i = 0; i < 600; i++) {
    const { rows } = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM channel_event WHERE result IS NULL',
    );
    if (rows[0].n === 0) {
      return;
    }
    await sleep(100);
  }
  throw new Error('events still pending after 60 s');
}

/**
 * A fresh simulator app per run: a channel applies updates 0–3 s after receiving them, so
 * updates of the previous run would otherwise still land in the next run's views.
 */
async function startSimulator(): Promise<{ app: INestApplication; port: number }> {
  const port = await freePort();
  const app = await NestFactory.create(SimulatorModule, { logger: false });
  await app.listen(port, '127.0.0.1');
  return { app, port };
}

async function runOnce(pool: Pool, r: Run, seed: number): Promise<RunResult> {
  await pool.query(
    `TRUNCATE conflict, inventory_push, assignment, stay, channel_event, channel_booking, channel,
              room, room_type, product, property RESTART IDENTITY CASCADE`,
  );
  await emptyQueues();
  const simulator = await startSimulator();
  const views = simulator.app.get(ChannelViewsService);
  views.reset(seed);
  await cli(['seed'], { CHANNEL_PUSH_BASE_URL: `http://127.0.0.1:${simulator.port}` });

  const apiPort = await freePort();
  const strategyEnv = { UPGRADE_STEPS: String(r.strategy.upgradeSteps) };
  let api: ChildProcess | undefined;
  let worker: ChildProcess | undefined;
  try {
    api = await startApp(
      'room-sync-api',
      [],
      { ...strategyEnv, PORT: String(apiPort) },
      'listening',
    );
    worker = await startApp('room-sync-worker', [], strategyEnv, 'consuming events');
    const speed = 86_400_000 / (r.daySeconds * 1000);
    const scenario: ScenarioConfig = {
      ...DEFAULT_SCENARIO,
      ...r.scenario.cfg,
      seed,
      days: r.days,
      speed,
    };
    const report = await sendAll(generateEvents(scenario), {
      baseUrl: `http://127.0.0.1:${apiPort}`,
      speed,
      views: r.sync ? (channel) => views.view(channel) : undefined,
      modeBKeepFree: r.strategy.modeBKeepFree,
    });
    if (report.byResult.ERROR > 0) {
      throw new Error(`${report.byResult.ERROR} messages failed`);
    }
    await waitIdle(pool);
    const { rows } = await pool.query<{ conflicts: number; upgraded: number }>(
      `SELECT (SELECT count(*) FROM conflict WHERE resolved_at IS NULL)::int AS conflicts,
              (SELECT count(*) FROM assignment WHERE active AND reason = 'UPGRADE')::int AS upgraded`,
    );
    return {
      sold: report.sold,
      conflicts: rows[0].conflicts,
      upgraded: rows[0].upgraded,
      refused: report.refused,
      closedByView: report.closedByView,
    };
  } finally {
    if (worker) await stop(worker);
    if (api) await stop(api);
    await simulator.app.close();
  }
}

interface Row {
  run: Run;
  total: RunResult;
  rates: number[];
}

const pct = (a: number, b: number) => (b === 0 ? '–' : `${((100 * a) / b).toFixed(1)}%`);
const range = (rates: number[]) =>
  `${(100 * Math.min(...rates)).toFixed(1)}–${(100 * Math.max(...rates)).toFixed(1)}%`;

async function measure(pool: Pool, run: Run, cache: Map<string, Row>): Promise<Row> {
  // Field by field: the same settings built in a different order must hit the same entry.
  const key = [run.scenario.name, run.strategy.name, run.sync, run.daySeconds, run.days].join('|');
  const known = cache.get(key);
  if (known) {
    return known;
  }
  const total: RunResult = { sold: 0, conflicts: 0, upgraded: 0, refused: 0, closedByView: 0 };
  const rates: number[] = [];
  for (const seed of SEEDS) {
    const result = await runOnce(pool, run, seed);
    (Object.keys(total) as (keyof RunResult)[]).forEach((k) => (total[k] += result[k]));
    rates.push(result.sold === 0 ? 0 : result.conflicts / result.sold);
    log(
      `${run.scenario.name} | ${run.strategy.name} | sync ${run.sync ? 'on' : 'off'} | ` +
        `day ${run.daySeconds}s | seed ${seed} ${JSON.stringify(result)}`,
    );
  }
  const row = { run, total, rates };
  cache.set(key, row);
  return row;
}

async function main(): Promise<void> {
  for (const app of ['room-sync-api', 'room-sync-worker', 'room-sync-cli']) {
    if (!existsSync(join(DIST, app, 'main.js'))) {
      throw new Error(`dist/apps/${app} is missing: run npm run build first`);
    }
  }
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  await cli(['migrate']);
  const cache = new Map<string, Row>();
  const started = Date.now();
  const sections: string[] = [];
  const base = { sync: true, daySeconds: DAY_SECONDS, days: DAYS };

  try {
    if (TABLES.includes('main')) {
      const lines = [
        '| Scenario | Strategy | Sold | Open conflicts | Overbooking rate | Per seed | Upgraded | Lost sales |',
        '|---|---|---|---|---|---|---|---|',
      ];
      for (const scenario of [BUSY, VERY_BUSY, STANDARD_HEAVY]) {
        for (const strategy of [UNPROTECTED, REASSIGN, LAST_ROOM]) {
          const { total: t, rates } = await measure(pool, { ...base, scenario, strategy }, cache);
          lines.push(
            `| ${scenario.name} | ${strategy.name} | ${t.sold} | ${t.conflicts} | ` +
              `${pct(t.conflicts, t.sold)} | ${range(rates)} | ${t.upgraded} | ` +
              `${t.refused + t.closedByView} |`,
          );
        }
      }
      sections.push(`## Strategies (sync on, one day in ${DAY_SECONDS} s)\n\n${lines.join('\n')}`);
    }

    if (TABLES.includes('sync') || TABLES.includes('speed')) {
      const lines = [
        '| Day replayed in | Channel sync | Sold | Open conflicts | Overbooking rate | Per seed | Not sold (view closed) |',
        '|---|---|---|---|---|---|---|',
      ];
      const speeds = [
        ...(TABLES.includes('sync') ? [{ daySeconds: DAY_SECONDS, days: DAYS }] : []),
        ...(TABLES.includes('speed') ? [{ daySeconds: SLOW_DAY_SECONDS, days: 1 }] : []),
      ];
      for (const speed of speeds) {
        for (const sync of [false, true]) {
          const { total: t, rates } = await measure(
            pool,
            { ...speed, sync, scenario: BUSY, strategy: REASSIGN },
            cache,
          );
          lines.push(
            `| ${speed.daySeconds} s (${speed.days} day${speed.days > 1 ? 's' : ''}) | ` +
              `${sync ? 'on' : 'off'} | ${t.sold} | ${t.conflicts} | ${pct(t.conflicts, t.sold)} | ` +
              `${range(rates)} | ${t.closedByView} |`,
          );
        }
      }
      sections.push(
        `## Channel sync and speed (${BUSY.name}, ${REASSIGN.name})\n\n${lines.join('\n')}`,
      );
    }
  } finally {
    await pool.end();
  }

  const minutes = Math.round((Date.now() - started) / 60000);
  const md = `# Measurements

Generated by \`npm run measure\` on ${new Date().toISOString().slice(0, 10)} (${minutes} min). Simulated traffic, not real data.

Setup: the demo motel (30 rooms: Standard 15, Deluxe 10, Suite 5), overnight and 4-hour stays with a 30-minute buffer;
3 channels (one asks first, two sell first and notify 0–5 s later); 5% retries, 2% out of order, 10% cancellations,
5% changes; channels apply inventory updates 0–3 s after receiving them. The built API and worker run as separate
processes; strategies differ only in settings. Seeds ${SEEDS.join(', ')}; totals over seeds, "per seed" is the lowest
and highest rate of a single seed.

- Overbooking rate = open conflicts at the end / bookings the channels sold.
- Upgraded = guests placed one type up at the same price.
- Lost sales = mode A refusals + mode B sales a channel's view stopped.
- Strategies: unprotected (\`UPGRADE_STEPS=0\`), reassign (\`UPGRADE_STEPS=1\`),
  reassign + last room (mode B channels also stop when their view shows one room left, \`SIM_MODE_B_KEEP_FREE=1\`).

${sections.join('\n\n')}
`;
  writeFileSync(OUT, md);
  log(`written ${OUT}`);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
