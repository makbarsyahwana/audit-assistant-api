import {
  Body,
  Controller,
  Get,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GovernanceService } from './governance.service';
import { SetKillSwitchDto } from './dto/kill-switch.dto';

@ApiTags('governance')
@Controller('governance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@ApiBearerAuth()
export class GovernanceController {
  constructor(private readonly governance: GovernanceService) {}

  @Get('models')
  @ApiOperation({ summary: 'Model cards for every configured LLM tier' })
  models() {
    return this.governance.modelCards();
  }

  @Get('kill-switch')
  @ApiOperation({ summary: 'Current kill-switch level (ASI09)' })
  killSwitch() {
    return this.governance.killSwitch();
  }

  @Post('kill-switch')
  @ApiOperation({
    summary: 'Set the kill-switch level; logged as an audit event',
  })
  setKillSwitch(@Body() dto: SetKillSwitchDto, @Request() req: any) {
    return this.governance.setKillSwitch(
      dto.level,
      dto.reason ?? '',
      req.user.id,
    );
  }

  @Get('drift-alerts')
  @ApiOperation({ summary: 'Answer-quality drift alerts from the engine' })
  driftAlerts() {
    return this.governance.driftAlerts();
  }
}

@ApiTags('health')
@Controller('health')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@ApiBearerAuth()
export class SystemStatusController {
  constructor(private readonly governance: GovernanceService) {}

  @Get('status')
  @ApiOperation({ summary: 'Service checks and 24-hour metrics (admin)' })
  status() {
    return this.governance.systemStatus();
  }
}
