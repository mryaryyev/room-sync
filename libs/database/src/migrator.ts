import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Pool } from 'pg';

/** Arbitrary constant: only one process may run migrations at a time. */
const MIGRATION_LOCK_ID = 727_001;

const MIGRATION_FILE = /^\d{3}_.+\.sql$/;

/**
 * `migrations/` next to package.json. Resolved from the working directory, not from
 * __dirname, because the built CLI is one webpack bundle under dist/.
 */
export function defaultMigrationsDir(cwd = process.cwd()): string {
  return resolve(cwd, 'migrations');
}

/** Migration files in apply order: `NNN_name.sql`, sorted by name. Other files are ignored. */
export function pendingMigrations(files: string[], applied: Iterable<string>): string[] {
  const done = new Set(applied);
  return files.filter((f) => MIGRATION_FILE.test(f) && !done.has(f)).sort();
}

/**
 * Applies every migration in `dir` that is not yet in `schema_migrations`,
 * each in its own transaction, under an advisory lock. Returns the names it applied.
 */
export async function runMigrations(pool: Pool, dir = defaultMigrationsDir()): Promise<string[]> {
  const files = await readdir(dir);
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations');

    for (const file of pendingMigrations(
      files,
      rows.map((r) => r.name),
    )) {
      const sql = await readFile(join(dir, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined);
    client.release();
  }
  return applied;
}
