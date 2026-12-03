import { Module } from '@nestjs/common';
import { AppConfigModule } from '@app/config';
import { DatabaseModule } from '@app/database';
import { ComponentsModule } from './components/components.module';

/** Background process: no HTTP port. Queue processors and scheduled jobs live in components/. */
@Module({
  imports: [AppConfigModule.forRoot(), DatabaseModule, ComponentsModule],
})
export class AppModule {}
