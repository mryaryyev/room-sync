import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { CliRunner } from './cli-runner';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });
  let code = 1;
  try {
    code = await app.get(CliRunner).run(process.argv.slice(2));
  } catch (error) {
    new Logger('Cli').error(error instanceof Error ? error.message : String(error));
  } finally {
    await app.close();
  }
  process.exit(code);
}

void bootstrap();
