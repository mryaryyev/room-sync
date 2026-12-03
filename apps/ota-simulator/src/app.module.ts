import { Module } from '@nestjs/common';
import { SimulatorConfigModule } from '@app/config';
import { ComponentsModule } from './components/components.module';

/** Test tool that plays the sales channels. Talks to the API over HTTP; no database. */
@Module({
  imports: [SimulatorConfigModule.forRoot(), ComponentsModule],
})
export class AppModule {}
