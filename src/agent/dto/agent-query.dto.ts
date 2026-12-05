import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AgentQueryDto {
  @ApiProperty({ example: 'What is the indemnity cap in the MSA?' })
  @IsString()
  @MaxLength(4000)
  question: string;

  @ApiProperty({ example: 'engagement-uuid' })
  @IsString()
  engagementId: string;

  @ApiPropertyOptional({
    default: true,
    description: 'Also search the shared library',
  })
  @IsBoolean()
  @IsOptional()
  includeGlobal?: boolean;

  @ApiPropertyOptional({ type: [String], example: ['ID'] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  jurisdictions?: string[];

  @ApiPropertyOptional({
    description: 'Continue an earlier conversation (from the "done" event)',
  })
  @IsUUID()
  @IsOptional()
  sessionId?: string;
}
