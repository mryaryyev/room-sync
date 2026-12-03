import { Module } from '@nestjs/common';
import { SimulationModule } from '@app/simulation';
import { InventoryPushController } from './inventory-push.controller';

@Module({
  imports: [SimulationModule],
  controllers: [InventoryPushController],
})
export class InventoryPushModule {}
