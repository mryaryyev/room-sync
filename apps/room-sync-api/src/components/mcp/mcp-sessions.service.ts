import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { Access } from '@app/access';
import { McpToolsService } from './mcp-tools.service';

/** Open sessions per API process; more are refused (503) until some close or expire. */
export const MAX_SESSIONS = 100;
/** A session with no request for this long is closed. */
export const SESSION_IDLE_MS = 30 * 60_000;

export interface McpSession {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  access: Access;
  lastSeen: number;
}

/**
 * Streamable HTTP sessions, kept in memory. Stateful on purpose: a confirmation question
 * (elicitation) is a request from the server to the client in the middle of a tool call, and the
 * answer must come back to the same session. With more than one API process this needs sticky
 * sessions (or a shared store); the demo runs one.
 */
@Injectable()
export class McpSessionsService implements OnModuleDestroy {
  private readonly logger = new Logger(McpSessionsService.name);
  private readonly sessions = new Map<string, McpSession>();
  private readonly sweeper = setInterval(() => void this.closeIdle(), 60_000).unref();

  constructor(private readonly tools: McpToolsService) {}

  get(sessionId: string): McpSession | undefined {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastSeen = Date.now();
    }
    return session;
  }

  get size(): number {
    return this.sessions.size;
  }

  /** A new session for the caller; it is stored once the initialize request succeeds. */
  async open(access: Access): Promise<McpSession | null> {
    if (this.sessions.size >= MAX_SESSIONS) {
      return null;
    }
    const server = this.tools.build(access);
    const session: McpSession = {
      server,
      access,
      lastSeen: Date.now(),
      transport: new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          this.sessions.set(id, session);
          this.logger.log(`session opened for ${access.name} (${this.sessions.size} open)`);
        },
      }),
    };
    session.transport.onclose = () => {
      if (session.transport.sessionId) {
        this.sessions.delete(session.transport.sessionId);
      }
    };
    await server.connect(session.transport);
    return session;
  }

  async closeIdle(now = Date.now()): Promise<void> {
    for (const session of [...this.sessions.values()]) {
      if (now - session.lastSeen > SESSION_IDLE_MS) {
        await session.server.close();
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.sweeper);
    await Promise.all([...this.sessions.values()].map((s) => s.server.close()));
  }
}
