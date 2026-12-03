import { Module } from '@nestjs/common';
import { DatabaseModule } from '@app/database';
import { InventoryModule } from '@app/inventory';
import { BookingRepository } from './booking.repository';
import { DemoSeedRepository } from './demo-seed.repository';
import { DemoSeedService } from './demo-seed.service';
import { EventProcessorService } from './event-processor.service';
import { IntakeService } from './intake.service';

/** Booking intake: storing channel events, applying them, the demo property. Needs AppConfigModule. */
@Module({
  imports: [DatabaseModule, InventoryModule],
  providers: [
    BookingRepository,
    DemoSeedRepository,
    DemoSeedService,
    EventProcessorService,
    IntakeService,
  ],
  exports: [DemoSeedService, EventProcessorService, IntakeService],
})
export class BookingModule {}
