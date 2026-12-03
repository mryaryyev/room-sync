import { Module } from '@nestjs/common';

/** Every feature of the worker (queue processors, scheduled jobs) is registered here. */
@Module({
  imports: [],
})
export class ComponentsModule {}
