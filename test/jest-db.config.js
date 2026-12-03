/** Integration tests: real PostgreSQL (DATABASE_URL) and Redis (REDIS_URL). */
module.exports = {
  rootDir: '..',
  testMatch: ['<rootDir>/test/db/**/*.db-spec.ts'],
  transform: { '^.+\\.ts$': 'ts-jest' },
  testEnvironment: 'node',
  moduleNameMapper: { '^@app/([^/]+)$': '<rootDir>/libs/$1/src' },
  testTimeout: 15000,
};
