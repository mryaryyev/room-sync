import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  InternalServerErrorException,
  Param,
  Post,
} from '@nestjs/common';
import { Message } from '@app/common';
import { ChannelViewsService } from '@app/simulation';
import { InventoryUpdateDto } from './dto/inventory-update.dto';

/** The simulated channels' inventory endpoint. Answers at once; the view changes after a lag. */
@Controller('channels/:code/inventory')
export class InventoryPushController {
  constructor(private readonly views: ChannelViewsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  receive(@Param('code') code: string, @Body() update: InventoryUpdateDto): void {
    if (this.views.failing.has(code)) {
      throw new InternalServerErrorException(Message.SIMULATED_CHANNEL_DOWN);
    }
    this.views.receive(code, update);
  }
}
