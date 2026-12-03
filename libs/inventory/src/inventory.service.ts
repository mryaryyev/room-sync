import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { withTransaction } from '@app/database';
import { AssignmentKind, HoldReason } from './inventory.enum';
import { ProductNotFoundError } from './inventory.errors';
import { InventoryRepository } from './inventory.repository';
import { FreeRoom, HoldInput, StayRange, StayRequest, TypeAvailability } from './inventory.types';
import { resolveLocalWindow } from './local-window';

/** STAY for guests (assigned or upgraded), BLOCK for the owner's maintenance / stop-sell. */
export function assignmentKindFor(reason: HoldReason): AssignmentKind {
  return reason === HoldReason.ASSIGNED || reason === HoldReason.UPGRADE
    ? AssignmentKind.STAY
    : AssignmentKind.BLOCK;
}

/** Time-range inventory: which room is held when. The EXCLUDE constraint has the last word. */
@Injectable()
export class InventoryService {
  constructor(private readonly repository: InventoryRepository) {}

  /** Product + local request → instants in the property's time zone (buffer included). */
  async resolveRange(productId: string, req: StayRequest, tx?: PoolClient): Promise<StayRange> {
    const product = await this.repository.findProduct(productId, tx);
    if (!product) {
      throw new ProductNotFoundError(productId);
    }
    const window = resolveLocalWindow(product, req);
    return this.repository.toInstants(window, product.timezone, tx);
  }

  /**
   * Holds a room for [start, occupiedEnd). Throws RoomUnavailableError on overlap.
   *
   * The room row is locked first (FOR UPDATE). Without it, concurrent inserts into the
   * exclusion index can wait on each other in a cycle; PostgreSQL breaks that only after
   * deadlock_timeout (1 s) with 40P01. With the lock, holds on one room pass one by one
   * and the losers get 23P01 at once.
   *
   * With `tx`, runs inside the caller's transaction (the lock is kept until it ends).
   * Without, opens its own.
   */
  async hold(input: HoldInput, tx?: PoolClient): Promise<string> {
    const kind = assignmentKindFor(input.reason);
    const run = async (client: PoolClient) => {
      await this.repository.lockRoom(input.roomId, client);
      return this.repository.insertAssignment(input, kind, client);
    };
    return tx ? run(tx) : withTransaction(this.repository.pool, run);
  }

  /** Frees the room. The assignment row stays for history. */
  release(assignmentId: string, tx?: PoolClient): Promise<void> {
    return this.repository.deactivateAssignment(assignmentId, tx);
  }

  /** Rooms of a type free for the whole range, in the owner's assignment order. */
  findFreeRooms(
    roomTypeId: string,
    start: string,
    occupiedEnd: string,
    tx?: PoolClient,
  ): Promise<FreeRoom[]> {
    return this.repository.findFreeRooms(roomTypeId, start, occupiedEnd, tx);
  }

  /** Free and total rooms per type for a range: what a channel can still sell. */
  availability(
    propertyId: string,
    start: string,
    occupiedEnd: string,
    tx?: PoolClient,
  ): Promise<TypeAvailability[]> {
    return this.repository.availability(propertyId, start, occupiedEnd, tx);
  }
}
