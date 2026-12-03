import { envFilePaths } from '@app/config';

describe('envFilePaths', () => {
  it('development reads .env', () => {
    expect(envFilePaths(undefined)).toEqual(['.env']);
    expect(envFilePaths('development')).toEqual(['.env']);
  });

  it('production reads only .env.production', () => {
    expect(envFilePaths('production')).toEqual(['.env.production']);
  });
});
