import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Message } from '@app/common';
import { HealthService } from '@app/database';
import { HealthDto } from './dto/health.dto';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** REST health check for load balancers and uptime monitors. 503 when a dependency is down. */
  @Get()
  async check(): Promise<HealthDto> {
    const report = await this.health.check();
    if (!report.ok) {
      throw new ServiceUnavailableException({ message: Message.DEPENDENCY_DOWN, ...report });
    }
    return report;
  }
}
