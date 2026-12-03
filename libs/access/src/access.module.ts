import { Module } from '@nestjs/common';
import { AccessService } from './access.service';

/** Bearer tokens and scopes. Needs AppConfigModule. */
@Module({
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule {}
