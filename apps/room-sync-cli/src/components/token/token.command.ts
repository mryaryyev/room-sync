import { Injectable, Logger } from '@nestjs/common';
import { newAccessToken } from '@app/access';
import { CliCommand } from '../../cli-command';

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * `room-sync-cli token <name> <read|write>`: a new access token and its ACCESS_TOKENS entry.
 * The token is shown once and stored nowhere; the server keeps only its hash.
 */
@Injectable()
export class TokenCommand implements CliCommand {
  readonly name = 'token';
  readonly description = 'create an access token: token <name> <read|write>';
  private readonly logger = new Logger('Token');

  run([name, scope]: string[]): Promise<number> {
    if (!name || !NAME.test(name) || (scope !== 'read' && scope !== 'write')) {
      this.logger.error('usage: token <name> <read|write> (name: a-z, 0-9, - and _)');
      return Promise.resolve(1);
    }
    const created = newAccessToken(name, scope);
    this.logger.log(`token for ${name} (shown once, give it to the client): ${created.token}`);
    this.logger.log(`add to ACCESS_TOKENS (comma-separated) and restart the API: ${created.entry}`);
    return Promise.resolve(0);
  }
}
