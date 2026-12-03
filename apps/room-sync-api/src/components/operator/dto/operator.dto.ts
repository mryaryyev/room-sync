import { Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { IsEnum, IsString, Matches } from 'class-validator';
import { ActionOutcome, ActionResult, BlockReason, BlockRequest } from '@app/operator';

registerEnumType(BlockReason, { name: 'BlockReason' });
registerEnumType(ActionOutcome, { name: 'ActionOutcome' });

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Times are local to the property, 'YYYY-MM-DDTHH:MM'; `to` is exclusive. */
@InputType()
export class BlockRoomInput implements BlockRequest {
  @Field(() => ID)
  @IsString()
  propertyId!: string;

  @Field()
  @IsString()
  roomNumber!: string;

  @Field(() => BlockReason)
  @IsEnum(BlockReason)
  reason!: BlockReason;

  @Field()
  @Matches(LOCAL_TIME)
  from!: string;

  @Field()
  @Matches(LOCAL_TIME)
  to!: string;
}

@ObjectType('OperatorAction')
export class OperatorActionDto implements ActionResult {
  @Field(() => ID)
  actionId!: string;

  @Field(() => ActionOutcome)
  outcome!: ActionOutcome;

  @Field(() => ID, { nullable: true })
  blockId!: string | null;

  /** Inventory updates queued for the channels. */
  @Field(() => Int)
  updates!: number;
}

@ObjectType('Block')
export class BlockDto {
  @Field(() => ID)
  id!: string;

  @Field()
  roomNumber!: string;

  @Field()
  roomType!: string;

  @Field(() => BlockReason)
  reason!: BlockReason;

  @Field()
  start!: Date;

  @Field()
  end!: Date;

  /** Token name that placed it; null for blocks from the seed. */
  @Field(() => String, { nullable: true })
  createdBy!: string | null;
}
