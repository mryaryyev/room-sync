import { Module } from '@nestjs/common';
import { BookingModule } from '@app/booking';
import { InventoryPushProcessor } from './inventory-push.processor';

@Module({
  imports: [BookingModule],
  providers: [InventoryPushProcessor],
})
export class InventoryPushModule {}
