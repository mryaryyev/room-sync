import { Module } from '@nestjs/common';
import { SimulationModule } from '@app/simulation';
import { BookingListController } from './booking-list.controller';
import { InventoryPushController } from './inventory-push.controller';

@Module({
  imports: [SimulationModule],
  controllers: [InventoryPushController, BookingListController],
})
export class InventoryPushModule {}
