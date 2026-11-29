import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  Request,
  UseGuards,
  Res,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { Response } from 'express';
import { Role } from '@prisma/client';
import { AuditTrailService } from './audit-trail.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { PolicyService } from '../policy/policy.service';

/** Parse an optional "true"/"false" query flag. */
function parseBoolFlag(value?: string): boolean | undefined {
  if (value === undefined || value === '') return undefined;
  return value === 'true' || value === '1';
}

@ApiTags('audit-trail')
@Controller('audit-trail')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class AuditTrailController {
  constructor(
    private readonly auditTrailService: AuditTrailService,
    private readonly policyService: PolicyService,
  ) {}

  /**
   * Engagements the caller may read query logs for. Admins see everything
   * (undefined = no restriction); everyone else is limited to engagements
   * they are a member of, so query text and answers never leak across clients.
   */
  private async allowedEngagementIds(user: {
    id: string;
    role: Role;
  }): Promise<string[] | undefined> {
    if (user.role === Role.ADMIN) return undefined;
    const { engagementIds } = await this.policyService.getEngagementFilters(
      user.id,
      user.role,
    );
    return engagementIds;
  }

  @Get('queries')
  @Roles(Role.ADMIN, Role.AUDIT_MANAGER, Role.AUDITOR)
  @ApiOperation({ summary: 'List query logs (paginated)' })
  @ApiQuery({ name: 'engagementId', required: false })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({
    name: 'abstained',
    required: false,
    type: Boolean,
    description:
      'true = only questions the system could not answer from the corpus',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async findQueries(
    @Request() req: any,
    @Query('engagementId') engagementId?: string,
    @Query('userId') userId?: string,
    @Query('abstained') abstained?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditTrailService.findQueries({
      engagementId,
      allowedEngagementIds: await this.allowedEngagementIds(req.user),
      userId,
      abstained: parseBoolFlag(abstained),
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 20,
    });
  }

  @Get('events')
  @Roles(Role.ADMIN, Role.AUDIT_MANAGER, Role.AUDITOR)
  @ApiOperation({ summary: 'List compliance audit events (paginated)' })
  @ApiQuery({ name: 'engagementId', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async findEvents(
    @Request() req: any,
    @Query('engagementId') engagementId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditTrailService.findEvents({
      engagementId,
      allowedEngagementIds: await this.allowedEngagementIds(req.user),
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? Math.min(parseInt(limit, 10), 500) : 50,
    });
  }

  @Get('queries/:id')
  @Roles(Role.ADMIN, Role.AUDIT_MANAGER, Role.AUDITOR)
  @ApiOperation({ summary: 'Get query log detail with retrieval events' })
  async findQueryById(@Request() req: any, @Param('id') id: string) {
    const log = await this.auditTrailService.findQueryById(id);
    const allowed = await this.allowedEngagementIds(req.user);
    if (allowed && !allowed.includes(log.engagementId)) {
      throw new ForbiddenException('No access to this engagement');
    }
    return log;
  }

  @Get('export')
  @Roles(Role.ADMIN, Role.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Export audit trail to CSV or JSON' })
  @ApiQuery({ name: 'engagementId', required: false })
  @ApiQuery({ name: 'abstained', required: false, type: Boolean })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'] })
  async exportQueries(
    @Request() req: any,
    @Query('engagementId') engagementId?: string,
    @Query('abstained') abstained?: string,
    @Query('format') format?: 'json' | 'csv',
    @Res() res?: Response,
  ) {
    const result = await this.auditTrailService.exportQueries({
      engagementId,
      allowedEngagementIds: await this.allowedEngagementIds(req.user),
      abstained: parseBoolFlag(abstained),
      format: format || 'json',
    });

    if (format === 'csv' && res) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename=audit-trail.csv',
      );
      res.send(result);
      return;
    }

    if (res) {
      res.json(result);
    }
  }
}
