import { Module } from '@nestjs/common';
import { TokenCommand } from './token.command';

@Module({
  providers: [TokenCommand],
  exports: [TokenCommand],
})
export class TokenModule {}
