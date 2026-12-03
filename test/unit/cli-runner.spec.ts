import { CliCommand } from '../../apps/room-sync-cli/src/cli-command';
import { CliRunner } from '../../apps/room-sync-cli/src/cli-runner';

function command(name: string, code: number): CliCommand & { run: jest.Mock } {
  return { name, description: name, run: jest.fn().mockResolvedValue(code) };
}

describe('CliRunner', () => {
  it('runs the named command with the remaining args', async () => {
    const health = command('health', 0);
    const runner = new CliRunner([health, command('other', 0)]);
    await expect(runner.run(['health', '--x'])).resolves.toBe(0);
    expect(health.run).toHaveBeenCalledWith(['--x']);
  });

  it('passes the command exit code through', async () => {
    const runner = new CliRunner([command('health', 1)]);
    await expect(runner.run(['health'])).resolves.toBe(1);
  });

  it('fails with exit code 1 for an unknown or missing command', async () => {
    const runner = new CliRunner([command('health', 0)]);
    await expect(runner.run(['nope'])).resolves.toBe(1);
    await expect(runner.run([])).resolves.toBe(1);
  });
});
