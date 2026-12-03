import {
  ANONYMOUS,
  AccessScope,
  AccessService,
  InvalidAccessTokenError,
  WriteAccessRequiredError,
  hashAccessToken,
  newAccessToken,
} from '@app/access';

describe('AccessService', () => {
  const owner = newAccessToken('owner', 'write');
  const demo = newAccessToken('demo', 'read');
  const entry = (line: string) => {
    const [name, scope, sha256] = line.split(':');
    return { name, scope: scope as 'read' | 'write', sha256 };
  };
  const service = new AccessService({
    accessTokens: [entry(owner.entry), entry(demo.entry)],
  } as never);

  it('new tokens: 43 URL-safe characters; the entry holds only their SHA-256', () => {
    expect(owner.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(owner.entry).toBe(`owner:write:${hashAccessToken(owner.token)}`);
    expect(owner.entry).not.toContain(owner.token);
  });

  it('no header is anonymous read access', () => {
    expect(service.identify(undefined)).toEqual(ANONYMOUS);
    expect(service.canWrite(ANONYMOUS)).toBe(false);
  });

  it('a known bearer token gets its name and scope', () => {
    expect(service.identify(`Bearer ${owner.token}`)).toEqual({
      name: 'owner',
      scope: AccessScope.WRITE,
    });
    expect(service.identify(`bearer ${demo.token}`)).toEqual({
      name: 'demo',
      scope: AccessScope.READ,
    });
  });

  it('an unknown or malformed token is an error, never anonymous', () => {
    expect(() => service.identify('Bearer nope')).toThrow(InvalidAccessTokenError);
    expect(() => service.identify(owner.token)).toThrow(InvalidAccessTokenError);
    expect(() => service.identify('Basic abc')).toThrow(InvalidAccessTokenError);
  });

  it('writes need the write scope', () => {
    expect(() => service.requireWrite(service.identify(`Bearer ${demo.token}`))).toThrow(
      WriteAccessRequiredError,
    );
    expect(() => service.requireWrite(service.identify(`Bearer ${owner.token}`))).not.toThrow();
  });
});
