import { Module } from '@nestjs/common';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';
import { RagClientModule } from '../rag-client/rag-client.module';
import { PolicyModule } from '../policy/policy.module';

@Module({
  imports: [RagClientModule, PolicyModule],
  controllers: [DocumentsController],
  providers: [DocumentsService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
