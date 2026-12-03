import { Controller, Get, InternalServerErrorException, Param } from '@nestjs/common';
import { Message } from '@app/common';
import { ChannelBookingList } from '@app/contracts';
import { ChannelViewsService } from '@app/simulation';

/** The simulated channels' booking list: what room-sync's health probe reads. */
@Controller('channels/:code/bookings')
export class BookingListController {
  constructor(private readonly views: ChannelViewsService) {}

  @Get()
  list(@Param('code') code: string): ChannelBookingList {
    if (this.views.probeFailing.has(code)) {
      throw new InternalServerErrorException(Message.SIMULATED_CHANNEL_DOWN);
    }
    return { bookings: this.views.recentBookings(code) };
  }
}
