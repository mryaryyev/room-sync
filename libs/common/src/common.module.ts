import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { DomainErrorFilter } from './domain-error.filter';
import { LoggingInterceptor } from './logging.interceptor';

/** Registers the logging interceptor and the domain error filter for an HTTP app. */
@Module({
  providers: [
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: DomainErrorFilter },
  ],
})
export class CommonModule {}
