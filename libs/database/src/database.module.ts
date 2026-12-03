import { Module } from '@nestjs/common';
import { HealthService } from './health.service';
import { PostgresModule } from './postgres.module';
import { RedisModule } from './redis.module';

/** PostgreSQL pool + Redis client shared by all apps. Needs AppConfigModule. */
@Module({
  imports: [PostgresModule, RedisModule],
  providers: [HealthService],
  exports: [HealthService],
})
export class DatabaseModule {}
