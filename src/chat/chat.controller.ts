import {
  Controller,
  Get,
  Param,
  Post,
  Body,
  Query,
  UseGuards,
  Request,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { ChatService } from './chat.service';
import { ChatHistoryService } from './chat-history.service';
import { QueryDto } from './dto/query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('chat')
@Controller('chat')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly history: ChatHistoryService,
  ) {}

  @Post('query')
  @ApiOperation({
    summary: 'Send a query to the AI audit assistant (invokes LangGraph agent)',
  })
  async query(@Body() dto: QueryDto, @Request() req: any) {
    return this.chatService.query(dto, user(req));
  }

  @Get('threads')
  @ApiOperation({
    summary: 'Your conversations in an engagement, newest first',
  })
  @ApiQuery({ name: 'engagementId', required: true })
  threads(
    @Query('engagementId', ParseUUIDPipe) engagementId: string,
    @Request() req: any,
  ) {
    return this.history.listThreads(user(req), engagementId);
  }

  @Get('threads/:threadId')
  @ApiOperation({ summary: 'Messages of one of your conversations' })
  @ApiQuery({ name: 'engagementId', required: true })
  thread(
    @Param('threadId') threadId: string,
    @Query('engagementId', ParseUUIDPipe) engagementId: string,
    @Request() req: any,
  ) {
    return this.history.getThread(user(req), engagementId, threadId);
  }
}

function user(req: any) {
  return { id: req.user.id, email: req.user.email, role: req.user.role };
}
