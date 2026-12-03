import { Module } from '@nestjs/common';
import { ChannelViewsService } from './channel-views.service';
import { SimulationService } from './simulation.service';

@Module({
  providers: [ChannelViewsService, SimulationService],
  exports: [ChannelViewsService, SimulationService],
})
export class SimulationModule {}
