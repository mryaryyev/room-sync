import { Module } from '@nestjs/common';
import { ReadModelModule } from '@app/read-model';
import { BoardResolver } from './board.resolver';

/** Dashboard reads and the live change signal (GraphQL subscription). */
@Module({
  imports: [ReadModelModule],
  providers: [BoardResolver],
})
export class BoardModule {}
