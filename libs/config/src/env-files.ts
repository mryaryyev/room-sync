/**
 * Which env file the apps read. Development uses `.env`; production (NODE_ENV=production)
 * uses `.env.production` only, so a development run can never pick up production settings.
 * Real environment variables always win over the file.
 */
export function envFilePaths(nodeEnv = process.env.NODE_ENV): string[] {
  return nodeEnv === 'production' ? ['.env.production'] : ['.env'];
}
