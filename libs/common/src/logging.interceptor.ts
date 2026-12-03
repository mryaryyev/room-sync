import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';

/** Logs every REST request and GraphQL operation with its duration. */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('Request');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const started = Date.now();
    const label = this.describe(context);
    const done = (outcome: string) =>
      this.logger.log(`${label} ${outcome} ${Date.now() - started}ms`);

    return next.handle().pipe(
      tap({
        next: () => {
          if (context.getType() === 'http') {
            done(String(context.switchToHttp().getResponse<Response>().statusCode));
          } else {
            done('ok');
          }
        },
        error: (error: Error) => done(`failed (${error.name})`),
      }),
    );
  }

  private describe(context: ExecutionContext): string {
    if (context.getType<string>() === 'graphql') {
      const info = GqlExecutionContext.create(context).getInfo<{
        parentType: { name: string };
        fieldName: string;
      }>();
      return `GraphQL ${info.parentType.name}.${info.fieldName}`;
    }
    const request = context.switchToHttp().getRequest<Request>();
    return `${request.method} ${request.originalUrl ?? request.url}`;
  }
}
