import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { HealthService } from '@app/database';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();

  const report = await app.get(HealthService).check();
  new Logger('Worker').log(`started (db: ${report.db}, redis: ${report.redis})`);
}

void bootstrap();
