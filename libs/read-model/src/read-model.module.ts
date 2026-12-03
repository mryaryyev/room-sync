import { Module } from '@nestjs/common';
import { DatabaseModule } from '@app/database';
import { InventorySignalService } from './inventory-signal.service';
import { ReadModelRepository } from './read-model.repository';
import { ReadModelService } from './read-model.service';

/** Dashboard reads and the inventory-changed signal. Needs AppConfigModule. */
@Module({
  imports: [DatabaseModule],
  providers: [ReadModelRepository, ReadModelService, InventorySignalService],
  exports: [ReadModelService, InventorySignalService],
})
export class ReadModelModule {}
