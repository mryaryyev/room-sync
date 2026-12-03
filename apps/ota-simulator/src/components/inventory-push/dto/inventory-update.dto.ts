import { IsISO8601, IsInt, IsString, Min } from 'class-validator';
import { InventoryUpdate } from '@app/contracts';

export class InventoryUpdateDto implements InventoryUpdate {
  @IsString()
  roomType!: string;

  @IsISO8601()
  start!: string;

  @IsISO8601()
  end!: string;

  @IsInt()
  @Min(0)
  free!: number;
}
