import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ChannelViewsService } from '@app/simulation';
import { InventoryUpdateDto } from './dto/inventory-update.dto';

/** The simulated channels' inventory endpoint. Answers at once; the view changes after a lag. */
@Controller('channels/:code/inventory')
export class InventoryPushController {
  constructor(private readonly views: ChannelViewsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  receive(@Param('code') code: string, @Body() update: InventoryUpdateDto): void {
    this.views.receive(code, update);
  }
}
