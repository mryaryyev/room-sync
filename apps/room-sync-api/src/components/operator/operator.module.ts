import { Module } from '@nestjs/common';
import { AccessModule } from '@app/access';
import { OperatorModule as OperatorLibModule } from '@app/operator';
import { OperatorResolver } from './operator.resolver';
import { WriteAccessGuard } from './write-access.guard';

/** Room blocks: GraphQL mutations behind a write-scope token. */
@Module({
  imports: [OperatorLibModule, AccessModule],
  providers: [OperatorResolver, WriteAccessGuard],
})
export class OperatorModule {}
