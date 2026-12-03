import { Module } from '@nestjs/common';
import { AppConfigModule } from '@app/config';
import { ComponentsModule } from './components/components.module';

/** One-shot commands (migrate, seed, health). Starts, runs one command, exits. */
@Module({
  imports: [AppConfigModule.forRoot(), ComponentsModule],
})
export class AppModule {}
