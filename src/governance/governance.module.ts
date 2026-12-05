import { Module } from '@nestjs/common';
import { RagClientModule } from '../rag-client/rag-client.module';
import {
  GovernanceController,
  SystemStatusController,
} from './governance.controller';
import { GovernanceService } from './governance.service';

@Module({
  imports: [RagClientModule],
  controllers: [GovernanceController, SystemStatusController],
  providers: [GovernanceService],
})
export class GovernanceModule {}
