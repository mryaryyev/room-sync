import { Module } from '@nestjs/common';
import { BoardModule } from './board/board.module';
import { ChannelHealthModule } from './channel-health/channel-health.module';
import { ChannelIntakeModule } from './channel-intake/channel-intake.module';
import { HealthModule } from './health/health.module';
import { McpModule } from './mcp/mcp.module';
import { OperatorModule } from './operator/operator.module';

/** Every feature of the API is registered here. */
@Module({
  imports: [
    BoardModule,
    ChannelHealthModule,
    ChannelIntakeModule,
    HealthModule,
    McpModule,
    OperatorModule,
  ],
})
export class ComponentsModule {}
