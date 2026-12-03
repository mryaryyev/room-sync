import { Module } from '@nestjs/common';
import { InventoryPushModule } from './inventory-push/inventory-push.module';
import { SimulationModule } from './simulation/simulation.module';

/** Every feature of the simulator is registered here. */
@Module({
  imports: [InventoryPushModule, SimulationModule],
})
export class ComponentsModule {}
