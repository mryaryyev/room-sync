import { Field, ObjectType, registerEnumType } from '@nestjs/graphql';
import { ChannelAlert, ChannelAlertKind, ChannelHealth } from '@app/channel-health';
import { ChannelMode } from '@app/contracts';

registerEnumType(ChannelAlertKind, { name: 'ChannelAlertKind' });

@ObjectType('ChannelAlert')
export class ChannelAlertDto implements ChannelAlert {
  @Field(() => ChannelAlertKind)
  kind!: ChannelAlertKind;

  @Field()
  detail!: string;

  @Field()
  openedAt!: Date;
}

@ObjectType('ChannelHealth')
export class ChannelHealthDto implements ChannelHealth {
  @Field()
  code!: string;

  @Field(() => String)
  mode!: ChannelMode;

  /** True when the channel has no open alert. */
  @Field()
  ok!: boolean;

  @Field(() => Date, { nullable: true })
  lastEventAt!: Date | null;

  @Field(() => Date, { nullable: true })
  lastDeliveredAt!: Date | null;

  @Field(() => Date, { nullable: true })
  lastProbeOkAt!: Date | null;

  /** Bookings the channel lists that never reached us (reconciliation). */
  @Field(() => [String])
  missingBookings!: string[];

  @Field(() => [ChannelAlertDto])
  alerts!: ChannelAlertDto[];
}
