import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const KILL_SWITCH_LEVELS = ['active', 'soft_stop', 'hard_stop'] as const;
export type KillSwitchLevel = (typeof KILL_SWITCH_LEVELS)[number];

export class SetKillSwitchDto {
  @ApiProperty({ enum: KILL_SWITCH_LEVELS })
  @IsIn(KILL_SWITCH_LEVELS)
  level: KillSwitchLevel;

  @ApiPropertyOptional({ example: 'Investigating a bad answer' })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  reason?: string;
}
