import { Module } from '@nestjs/common';
import { BookingModule } from '@app/booking';
import { DatabaseModule } from '@app/database';
import { InventoryModule } from '@app/inventory';
import { ReadModelModule } from '@app/read-model';
import { OperatorRepository } from './operator.repository';
import { OperatorService } from './operator.service';

/** Owner actions on inventory (blocks) and the reads the AI tools need. Needs AppConfigModule. */
@Module({
  imports: [DatabaseModule, InventoryModule, BookingModule, ReadModelModule],
  providers: [OperatorRepository, OperatorService],
  exports: [OperatorService],
})
export class OperatorModule {}
