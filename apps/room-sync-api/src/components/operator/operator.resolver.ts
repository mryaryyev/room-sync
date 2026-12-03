import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Access } from '@app/access';
import { ActionSource, Confirmation, OperatorService } from '@app/operator';
import { BlockDto, BlockRoomInput, OperatorActionDto } from './dto/operator.dto';
import { CurrentAccess, WriteAccessGuard } from './write-access.guard';

/**
 * Room blocks over GraphQL, for screens. The caller's screen asks the person before it calls
 * (confirmation CALLER); the MCP tools ask through the protocol instead.
 */
@Resolver()
export class OperatorResolver {
  constructor(private readonly operator: OperatorService) {}

  /** Active blocks that have not ended yet, soonest first. */
  @Query(() => [BlockDto])
  async blocks(@Args('propertyId', { type: () => ID }) propertyId: string): Promise<BlockDto[]> {
    return (await this.operator.blocks(propertyId)).map((b) => ({
      id: b.id,
      roomNumber: b.room.number,
      roomType: b.room.roomType,
      reason: b.reason,
      start: b.start,
      end: b.end,
      createdBy: b.createdBy,
    }));
  }

  @Mutation(() => OperatorActionDto)
  @UseGuards(WriteAccessGuard)
  blockRoom(
    @Args('input') input: BlockRoomInput,
    @CurrentAccess() access: Access,
  ): Promise<OperatorActionDto> {
    return this.operator.block(
      { ...input },
      { name: access.name, source: ActionSource.GRAPHQL },
      Confirmation.CALLER,
    );
  }

  @Mutation(() => OperatorActionDto)
  @UseGuards(WriteAccessGuard)
  releaseBlock(
    @Args('propertyId', { type: () => ID }) propertyId: string,
    @Args('blockId', { type: () => ID }) blockId: string,
    @CurrentAccess() access: Access,
  ): Promise<OperatorActionDto> {
    return this.operator.release(
      propertyId,
      blockId,
      { name: access.name, source: ActionSource.GRAPHQL },
      Confirmation.CALLER,
    );
  }
}
