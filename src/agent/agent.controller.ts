import {
  Body,
  Controller,
  Get,
  Post,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../policy/casl-ability.factory';
import { AgentService } from './agent.service';
import { AgentQueryDto } from './dto/agent-query.dto';

function authUser(req: any): AuthUser {
  return { id: req.user.id, email: req.user.email, role: req.user.role };
}

@ApiTags('agent')
@Controller('agent')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class AgentController {
  constructor(private readonly agent: AgentService) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether the research agent is available to you' })
  status(@Request() req: any) {
    return this.agent.status(authUser(req));
  }

  @Post('query')
  @ApiOperation({
    summary:
      'Ask the research agent (Server-Sent Events: start, text, tool_call, tool_result, done, error)',
  })
  async query(
    @Body() dto: AgentQueryDto,
    @Request() req: any,
    @Res() res: Response,
  ): Promise<void> {
    await this.agent.stream(dto, authUser(req), res, (abort) =>
      req.on('close', abort),
    );
  }
}
