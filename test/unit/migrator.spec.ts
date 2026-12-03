import { defaultMigrationsDir, pendingMigrations } from '@app/database';

describe('pendingMigrations', () => {
  it('returns NNN_name.sql files not yet applied, in name order', () => {
    const files = ['002_b.sql', '001_a.sql', '010_c.sql'];
    expect(pendingMigrations(files, ['001_a.sql'])).toEqual(['002_b.sql', '010_c.sql']);
  });

  it('ignores files that are not migrations', () => {
    expect(pendingMigrations(['README.md', '1_x.sql', '001_a.sql.bak', '001_a.sql'], [])).toEqual([
      '001_a.sql',
    ]);
  });

  it('returns nothing when everything is applied', () => {
    expect(pendingMigrations(['001_a.sql'], ['001_a.sql'])).toEqual([]);
  });
});

describe('defaultMigrationsDir', () => {
  it('is ./migrations under the working directory, not next to the bundle', () => {
    expect(defaultMigrationsDir('/srv/room-sync')).toBe('/srv/room-sync/migrations');
  });
});
