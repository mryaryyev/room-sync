import { Field, ID, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  BookingRef,
  ConflictItem,
  InventoryChange,
  PropertySummary,
  RoomCard,
  RoomStatus,
  SegmentKind,
  TimelineRoom,
  TimelineSegment,
} from '@app/read-model';

registerEnumType(RoomStatus, { name: 'RoomStatus' });
registerEnumType(SegmentKind, { name: 'SegmentKind' });

@ObjectType('Property')
export class PropertyDto implements PropertySummary {
  @Field(() => ID)
  id!: string;

  @Field()
  name!: string;

  /** IANA time zone; the dashboard shows local times in it. */
  @Field()
  timezone!: string;
}

@ObjectType('BookingRef')
export class BookingRefDto implements BookingRef {
  @Field()
  channel!: string;

  @Field()
  externalId!: string;
}

@ObjectType('RoomCard')
export class RoomCardDto implements RoomCard {
  @Field(() => ID)
  roomId!: string;

  @Field()
  number!: string;

  @Field()
  roomType!: string;

  @Field(() => RoomStatus)
  status!: RoomStatus;

  @Field(() => Date, { nullable: true })
  until!: Date | null;

  @Field(() => BookingRefDto, { nullable: true })
  booking!: BookingRefDto | null;

  @Field(() => Date, { nullable: true })
  nextStartAt!: Date | null;
}

@ObjectType('TimelineSegment')
export class TimelineSegmentDto implements TimelineSegment {
  @Field(() => SegmentKind)
  kind!: SegmentKind;

  @Field()
  start!: Date;

  /** Guest leaves, or the block ends. */
  @Field()
  end!: Date;

  /** End of the hold, cleaning buffer included. */
  @Field()
  occupiedEnd!: Date;

  @Field(() => BookingRefDto, { nullable: true })
  booking!: BookingRefDto | null;

  @Field()
  upgraded!: boolean;
}

@ObjectType('TimelineRoom')
export class TimelineRoomDto implements TimelineRoom {
  @Field(() => ID)
  roomId!: string;

  @Field()
  number!: string;

  @Field()
  roomType!: string;

  @Field(() => [TimelineSegmentDto])
  segments!: TimelineSegmentDto[];
}

@ObjectType('Conflict')
export class ConflictDto implements ConflictItem {
  @Field(() => ID)
  id!: string;

  @Field(() => BookingRefDto)
  booking!: BookingRefDto;

  /** The type that was sold. */
  @Field()
  roomType!: string;

  @Field()
  product!: string;

  @Field()
  start!: Date;

  @Field()
  end!: Date;

  @Field()
  reason!: string;

  @Field()
  detectedAt!: Date;

  @Field(() => Date, { nullable: true })
  resolvedAt!: Date | null;

  @Field(() => String, { nullable: true })
  resolution!: string | null;
}

@ObjectType('InventoryChange')
export class InventoryChangeDto implements InventoryChange {
  @Field(() => ID)
  propertyId!: string;

  @Field()
  changedAt!: Date;
}
