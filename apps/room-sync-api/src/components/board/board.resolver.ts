import { Args, ID, Int, Query, Resolver, Subscription } from '@nestjs/graphql';
import { InventoryChange, InventorySignalService, ReadModelService } from '@app/read-model';
import {
  ConflictDto,
  InventoryChangeDto,
  PropertyDto,
  RoomCardDto,
  TimelineRoomDto,
} from './dto/board.dto';

/** Dashboard reads. Every field is one SQL round trip; nothing nested resolves per row. */
@Resolver()
export class BoardResolver {
  constructor(
    private readonly readModel: ReadModelService,
    private readonly signal: InventorySignalService,
  ) {}

  @Query(() => [PropertyDto])
  properties(): Promise<PropertyDto[]> {
    return this.readModel.properties();
  }

  /** Room cards at `at` (default: now). */
  @Query(() => [RoomCardDto])
  rooms(
    @Args('propertyId', { type: () => ID }) propertyId: string,
    @Args('at', { type: () => Date, nullable: true }) at?: Date | null,
  ): Promise<RoomCardDto[]> {
    return this.readModel.rooms(propertyId, at ?? new Date());
  }

  /** Every room with its holds overlapping [from, to); at most 31 days. */
  @Query(() => [TimelineRoomDto])
  timeline(
    @Args('propertyId', { type: () => ID }) propertyId: string,
    @Args('from', { type: () => Date }) from: Date,
    @Args('to', { type: () => Date }) to: Date,
  ): Promise<TimelineRoomDto[]> {
    return this.readModel.timeline(propertyId, from, to);
  }

  /** Newest first. `open`: true = unresolved, false = resolved, omitted = all. */
  @Query(() => [ConflictDto])
  conflicts(
    @Args('propertyId', { type: () => ID }) propertyId: string,
    @Args('open', { type: () => Boolean, nullable: true }) open?: boolean | null,
    @Args('limit', { type: () => Int, nullable: true }) limit?: number | null,
  ): Promise<ConflictDto[]> {
    return this.readModel.conflicts(propertyId, open ?? null, limit ?? undefined);
  }

  /** A signal after every processed event of the property; fetch the queries again on it. */
  @Subscription(() => InventoryChangeDto, { resolve: (change: InventoryChange) => change })
  async inventoryChanged(
    @Args('propertyId', { type: () => ID }) propertyId: string,
  ): Promise<AsyncIterableIterator<InventoryChange>> {
    await this.readModel.mustExist(propertyId);
    return this.signal.changes(propertyId);
  }
}
