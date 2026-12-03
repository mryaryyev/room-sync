import { Module } from '@nestjs/common';
import { SimulationModule } from './simulation/simulation.module';

/** Every feature of the simulator is registered here. */
@Module({
  imports: [SimulationModule],
})
export class ComponentsModule {}
