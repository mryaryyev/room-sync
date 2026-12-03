import { Module } from '@nestjs/common';
import { DatabaseModule } from '@app/database';
import { MigrateCommand } from './migrate.command';

@Module({
  imports: [DatabaseModule],
  providers: [MigrateCommand],
  exports: [MigrateCommand],
})
export class MigrateModule {}
