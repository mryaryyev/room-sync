import { Module } from '@nestjs/common';
import { BookingModule } from '@app/booking';
import { SeedCommand } from './seed.command';

@Module({
  imports: [BookingModule],
  providers: [SeedCommand],
  exports: [SeedCommand],
})
export class SeedModule {}
