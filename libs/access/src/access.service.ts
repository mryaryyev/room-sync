import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppConfigService } from '@app/config';
import { AccessScope } from './access.enum';
import { InvalidAccessTokenError, WriteAccessRequiredError } from './access.errors';
import { Access } from './access.types';

/** Without a token a caller may read, like the dashboard. */
export const ANONYMOUS: Access = { name: 'anonymous', scope: AccessScope.READ };

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 32 random bytes, URL-safe: a token and the ACCESS_TOKENS entry that accepts it. */
export function newAccessToken(
  name: string,
  scope: 'read' | 'write',
): { token: string; entry: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, entry: `${name}:${scope}:${hashAccessToken(token)}` };
}

/**
 * Bearer tokens from ACCESS_TOKENS. Only hashes are configured, so a leaked env file does not
 * leak a token; comparison is constant-time.
 */
@Injectable()
export class AccessService {
  constructor(private readonly config: AppConfigService) {}

  /** No header: anonymous read access. A header with an unknown token: an error, not anonymous. */
  identify(authorization: string | undefined): Access {
    if (!authorization) {
      return ANONYMOUS;
    }
    const m = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (!m) {
      throw new InvalidAccessTokenError();
    }
    const hash = Buffer.from(hashAccessToken(m[1]), 'hex');
    const entry = this.config.accessTokens.find((e) =>
      timingSafeEqual(Buffer.from(e.sha256, 'hex'), hash),
    );
    if (!entry) {
      throw new InvalidAccessTokenError();
    }
    return {
      name: entry.name,
      scope: entry.scope === 'write' ? AccessScope.WRITE : AccessScope.READ,
    };
  }

  canWrite(access: Access): boolean {
    return access.scope === AccessScope.WRITE;
  }

  requireWrite(access: Access): void {
    if (!this.canWrite(access)) {
      throw new WriteAccessRequiredError(access.name);
    }
  }
}
