import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { CommonModule } from '@app/common';
import { AppConfigModule, AppConfigService } from '@app/config';
import { DatabaseModule } from '@app/database';
import { ComponentsModule } from './components/components.module';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        autoSchemaFile: true,
        // Live dashboard signal over WebSocket at the same path (graphql-ws protocol).
        subscriptions: { 'graphql-ws': true },
        playground: false,
        introspection: !config.isProduction,
        // Clients get the message and code only (domain errors set both), never a stack trace.
        includeStacktraceInErrorResponses: false,
      }),
    }),
    CommonModule,
    DatabaseModule,
    ComponentsModule,
  ],
})
export class AppModule {}
