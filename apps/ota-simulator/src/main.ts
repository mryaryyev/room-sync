import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SimulatorConfigService } from '@app/config';
import { AppModule } from './app.module';
import { SimulationRunner } from './components/simulation/simulation.runner';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'warn', 'error'] });
  const config = app.get(SimulatorConfigService);
  const logger = new Logger('Simulator');
  let code = 0;
  try {
    if (config.sync) {
      // Channels receive inventory updates here (the demo seed points channels at this port).
      await app.listen(config.pushPort);
      logger.log(`channels receive inventory updates on :${config.pushPort}`);
    } else {
      await app.init();
    }
    await app.get(SimulationRunner).run();
  } catch (error) {
    logger.error(error instanceof Error ? error.message : String(error));
    code = 1;
  } finally {
    await app.close();
  }
  process.exit(code);
}

void bootstrap();
