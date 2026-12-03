import { Module } from '@nestjs/common';
import { AccessModule } from '@app/access';
import { ChannelHealthModule } from '@app/channel-health';
import { OperatorModule } from '@app/operator';
import { ReadModelModule } from '@app/read-model';
import { McpSessionsService } from './mcp-sessions.service';
import { McpToolsService } from './mcp-tools.service';
import { McpController } from './mcp.controller';

/** AI tools over MCP (Streamable HTTP at /mcp): reads for everyone, confirmed writes with a token. */
@Module({
  imports: [AccessModule, ChannelHealthModule, OperatorModule, ReadModelModule],
  controllers: [McpController],
  providers: [McpToolsService, McpSessionsService],
})
export class McpModule {}
