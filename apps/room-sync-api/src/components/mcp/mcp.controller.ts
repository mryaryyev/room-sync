import { All, Controller, Req, Res } from '@nestjs/common';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { Request, Response } from 'express';
import { Access, AccessService } from '@app/access';
import { DomainError } from '@app/common';
import { McpSessionsService } from './mcp-sessions.service';

/** JSON-RPC error codes used by MCP servers for transport-level problems. */
const SERVER_ERROR = -32000;

function reject(res: Response, status: number, message: string): void {
  if (status === 401) {
    res.setHeader('WWW-Authenticate', 'Bearer');
  }
  res.status(status).json({ jsonrpc: '2.0', error: { code: SERVER_ERROR, message }, id: null });
}

/**
 * MCP over Streamable HTTP at /mcp: POST for requests, GET for the server's event stream,
 * DELETE to end the session. A bearer token picks the tools (write scope adds the write tools);
 * without one the caller gets the read tools, like the GraphQL reads.
 */
@Controller('mcp')
export class McpController {
  constructor(
    private readonly access: AccessService,
    private readonly sessions: McpSessionsService,
  ) {}

  @All()
  async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
    let caller: Access;
    try {
      caller = this.access.identify(req.headers.authorization);
    } catch (error) {
      reject(res, 401, (error as DomainError).publicMessage);
      return;
    }

    const sessionId = req.headers['mcp-session-id'];
    if (typeof sessionId === 'string') {
      const session = this.sessions.get(sessionId);
      if (!session) {
        reject(res, 404, 'Session not found; initialize a new one');
        return;
      }
      // A session keeps the token it was opened with: another token cannot use it.
      if (session.access.name !== caller.name) {
        reject(res, 403, 'This session belongs to another token');
        return;
      }
      await session.transport.handleRequest(req, res, req.body);
      return;
    }

    if (req.method !== 'POST' || !isInitializeRequest(req.body)) {
      reject(res, 400, 'No session: send an initialize request first');
      return;
    }
    const session = await this.sessions.open(caller);
    if (!session) {
      reject(res, 503, 'Too many open sessions, try again later');
      return;
    }
    await session.transport.handleRequest(req, res, req.body);
  }
}
