import { ArgumentsHost, Logger } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { DomainError, DomainErrorFilter, DomainErrorKind, Message } from '@app/common';

class RoomTakenError extends DomainError {
  readonly kind = DomainErrorKind.CONFLICT;
  constructor() {
    super(Message.CONFLICT, 'room 101 is held');
  }
}

function httpHost() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('DomainErrorFilter', () => {
  const filter = new DomainErrorFilter();

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  it('maps a domain error to an HTTP status and a public message', () => {
    const { host, status, json } = httpHost();
    filter.catch(new RoomTakenError(), host);
    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith({
      statusCode: 409,
      error: 'RoomTakenError',
      message: Message.CONFLICT,
    });
  });

  it('never sends the internal detail to the client', () => {
    const { host, json } = httpHost();
    filter.catch(new RoomTakenError(), host);
    expect(JSON.stringify(json.mock.calls[0][0])).not.toContain('room 101');
  });

  it('returns a GraphQL error with the kind as code', () => {
    const host = { getType: () => 'graphql' } as unknown as ArgumentsHost;
    const result = filter.catch(new RoomTakenError(), host);
    expect(result).toBeInstanceOf(GraphQLError);
    expect((result as GraphQLError).message).toBe(Message.CONFLICT);
    expect((result as GraphQLError).extensions).toMatchObject({
      code: 'CONFLICT',
      statusCode: 409,
    });
  });
});
