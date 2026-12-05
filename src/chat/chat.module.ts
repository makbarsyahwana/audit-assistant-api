import { Module } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { RetrievalScopeService } from './retrieval-scope.service';
import { ChatHistoryService } from './chat-history.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PolicyModule } from '../policy/policy.module';
import { RagClientModule } from '../rag-client/rag-client.module';
import { AuditTrailModule } from '../audit-trail/audit-trail.module';
import { AgentModule } from '../agent/agent.module';

@Module({
  imports: [
    PolicyModule,
    RagClientModule,
    AuditTrailModule,
    PrismaModule,
    AgentModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, RetrievalScopeService, ChatHistoryService],
})
export class ChatModule {}
