import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { GraphQLError } from 'graphql';
import { DomainError, DomainErrorKind } from './domain-error';

const STATUS_BY_KIND: Record<DomainErrorKind, HttpStatus> = {
  [DomainErrorKind.NOT_FOUND]: HttpStatus.NOT_FOUND,
  [DomainErrorKind.CONFLICT]: HttpStatus.CONFLICT,
  [DomainErrorKind.INVALID_INPUT]: HttpStatus.BAD_REQUEST,
  [DomainErrorKind.UNAVAILABLE]: HttpStatus.SERVICE_UNAVAILABLE,
  [DomainErrorKind.UNAUTHENTICATED]: HttpStatus.UNAUTHORIZED,
  [DomainErrorKind.FORBIDDEN]: HttpStatus.FORBIDDEN,
};

export interface DomainErrorBody {
  statusCode: number;
  error: string;
  message: string;
}

export function toErrorBody(error: DomainError): DomainErrorBody {
  return {
    statusCode: STATUS_BY_KIND[error.kind],
    error: error.name,
    message: error.publicMessage,
  };
}

/** Maps domain errors from lib services to an HTTP response or a GraphQL error. */
@Catch(DomainError)
export class DomainErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(DomainErrorFilter.name);

  catch(error: DomainError, host: ArgumentsHost): GraphQLError | void {
    const body = toErrorBody(error);
    this.logger.warn(`${error.name}: ${error.message}`);

    if (host.getType<string>() === 'graphql') {
      return new GraphQLError(body.message, {
        extensions: { code: error.kind, statusCode: body.statusCode, error: body.error },
      });
    }
    host.switchToHttp().getResponse<Response>().status(body.statusCode).json(body);
  }
}
