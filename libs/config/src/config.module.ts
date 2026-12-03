import { DynamicModule, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfigService } from './config.service';
import { validateConfig } from './config.validation';
import { envFilePaths } from './env-files';

/**
 * Loads the env file for the current mode, validates it and exposes AppConfigService.
 * `forRoot()` is a function on purpose: validation runs when an app builds its module,
 * not when a file merely imports this lib (unit tests import it without any env).
 */
@Module({})
export class AppConfigModule {
  static forRoot(): DynamicModule {
    return {
      module: AppConfigModule,
      global: true,
      imports: [ConfigModule.forRoot({ envFilePath: envFilePaths(), validate: validateConfig })],
      providers: [AppConfigService],
      exports: [AppConfigService],
    };
  }
}
