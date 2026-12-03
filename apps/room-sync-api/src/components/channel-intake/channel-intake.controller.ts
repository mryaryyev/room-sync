import { Body, Controller, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { IntakeService } from '@app/booking';
import { IntakeResponse, IntakeResult } from '@app/contracts';
import { ChannelEventDto } from './dto/channel-event.dto';

/**
 * Channels post their booking events here. REST on purpose: the caller is a machine
 * and its retry logic works on HTTP status codes.
 *   200 ACCEPTED / DUPLICATE - stored (or stored before)
 *   409 REJECTED             - mode A only: no room, do not sell
 *   400                      - malformed event
 *   404                      - unknown channel
 *   503                      - mode A decision not ready in time; retry
 */
@Controller('channels/:code/events')
export class ChannelIntakeController {
  constructor(private readonly intake: IntakeService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async receive(
    @Param('code') code: string,
    @Body() event: ChannelEventDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<IntakeResponse> {
    const result = await this.intake.receive(code, event);
    if (result === IntakeResult.REJECTED) {
      // An answer, not an error: the body still says what happened.
      res.status(HttpStatus.CONFLICT);
    }
    return { result };
  }
}
