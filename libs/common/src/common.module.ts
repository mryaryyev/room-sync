import { Module, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { DomainErrorFilter } from './domain-error.filter';
import { LoggingInterceptor } from './logging.interceptor';

/**
 * Registers the logging interceptor, the domain error filter and DTO validation for an HTTP app.
 * Registered as providers (not in main.ts), so a test that builds the module gets them too.
 */
@Module({
  providers: [
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: DomainErrorFilter },
    { provide: APP_PIPE, useValue: new ValidationPipe({ whitelist: true, transform: true }) },
  ],
})
export class CommonModule {}
