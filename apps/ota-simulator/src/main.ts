import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { SimulationRunner } from './components/simulation/simulation.runner';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });
  let code = 0;
  try {
    await app.get(SimulationRunner).run();
  } catch (error) {
    new Logger('Simulator').error(error instanceof Error ? error.message : String(error));
    code = 1;
  } finally {
    await app.close();
  }
  process.exit(code);
}

void bootstrap();
