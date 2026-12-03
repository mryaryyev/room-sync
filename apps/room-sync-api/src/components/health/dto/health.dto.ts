import { Field, ObjectType } from '@nestjs/graphql';
import type { DependencyState, HealthReport } from '@app/database';

@ObjectType('Health')
export class HealthDto implements HealthReport {
  @Field()
  ok!: boolean;

  @Field(() => String)
  db!: DependencyState;

  @Field(() => String)
  redis!: DependencyState;
}
