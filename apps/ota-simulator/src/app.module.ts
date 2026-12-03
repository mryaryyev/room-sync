import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { SimulatorConfigModule } from '@app/config';
import { ComponentsModule } from './components/components.module';

/**
 * Test tool that plays the sales channels. Sends booking events to the API over HTTP and
 * receives inventory updates on its own port; no database.
 */
@Module({
  imports: [SimulatorConfigModule.forRoot(), ComponentsModule],
  providers: [
    { provide: APP_PIPE, useValue: new ValidationPipe({ whitelist: true, transform: true }) },
  ],
})
export class AppModule {}
