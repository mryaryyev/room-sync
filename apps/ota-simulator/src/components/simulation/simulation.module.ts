import { Module } from '@nestjs/common';
import { SimulationModule as SimulationLibModule } from '@app/simulation';
import { SimulationRunner } from './simulation.runner';

@Module({
  imports: [SimulationLibModule],
  providers: [SimulationRunner],
  exports: [SimulationRunner],
})
export class SimulationModule {}
