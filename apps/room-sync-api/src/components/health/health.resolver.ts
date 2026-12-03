import { Query, Resolver } from '@nestjs/graphql';
import { HealthService } from '@app/database';
import { HealthDto } from './dto/health.dto';

@Resolver(() => HealthDto)
export class HealthResolver {
  constructor(private readonly healthService: HealthService) {}

  /** Same report as GET /health; never throws, the client reads `ok`. */
  @Query(() => HealthDto)
  health(): Promise<HealthDto> {
    return this.healthService.check();
  }
}
