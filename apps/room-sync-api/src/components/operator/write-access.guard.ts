import { CanActivate, ExecutionContext, Injectable, createParamDecorator } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import type { Request } from 'express';
import { Access, AccessService } from '@app/access';

type RequestWithAccess = Request & { access?: Access };

const requestOf = (context: ExecutionContext): RequestWithAccess =>
  GqlExecutionContext.create(context).getContext<{ req: RequestWithAccess }>().req;

/** GraphQL mutations need a bearer token with write scope; the caller is kept on the request. */
@Injectable()
export class WriteAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = requestOf(context);
    const access = this.access.identify(req.headers.authorization);
    this.access.requireWrite(access);
    req.access = access;
    return true;
  }
}

/** The caller that WriteAccessGuard accepted. */
export const CurrentAccess = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Access => requestOf(context).access as Access,
);
