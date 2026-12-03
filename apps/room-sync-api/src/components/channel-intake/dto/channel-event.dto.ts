import { Type } from 'class-transformer';
import {
  IsDefined,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { BookingProduct, BookingState, ChannelEvent, ChannelEventType } from '@app/contracts';

export class BookingStateDto implements BookingState {
  @IsString()
  roomType!: string;

  @IsEnum(BookingProduct)
  product!: BookingProduct;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  nights?: number;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/)
  startTime?: string;
}

/** The body of POST /channels/:code/events. Shape: ChannelEvent in libs/contracts. */
export class ChannelEventDto implements ChannelEvent {
  @IsString()
  externalId!: string;

  @IsInt()
  @Min(1)
  version!: number;

  @IsEnum(ChannelEventType)
  type!: ChannelEventType;

  // Required except for CANCEL. ValidateNested alone lets a missing object through.
  @ValidateIf((e: ChannelEventDto) => e.type !== ChannelEventType.CANCEL)
  @IsDefined()
  @ValidateNested()
  @Type(() => BookingStateDto)
  booking?: BookingStateDto;

  @IsISO8601()
  occurredAt!: string;
}
