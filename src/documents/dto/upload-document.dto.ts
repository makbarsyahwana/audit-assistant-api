import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Confidentiality, DocType } from '@prisma/client';

/** Multipart form fields sent with POST /documents/upload (alongside `file`). */
export class UploadDocumentDto {
  @ApiProperty({
    example: 'engagement-uuid',
    description:
      'Engagement the document belongs to (ignored for global uploads)',
  })
  @IsString()
  @IsOptional()
  engagementId?: string;

  @ApiPropertyOptional({ description: 'Defaults to the file name' })
  @IsString()
  @MaxLength(300)
  @IsOptional()
  title?: string;

  @ApiPropertyOptional({ enum: DocType, default: DocType.EVIDENCE })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsEnum(DocType)
  @IsOptional()
  docType?: DocType;

  @ApiPropertyOptional({
    enum: Confidentiality,
    default: Confidentiality.INTERNAL,
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsEnum(Confidentiality)
  @IsOptional()
  confidentiality?: Confidentiality;

  @ApiPropertyOptional({ example: 'ISO 27001' })
  @IsString()
  @IsOptional()
  framework?: string;

  @ApiPropertyOptional({ example: 'A.12.1' })
  @IsString()
  @IsOptional()
  clauseId?: string;

  @ApiPropertyOptional({ example: 'CTRL-001' })
  @IsString()
  @IsOptional()
  controlId?: string;

  @ApiPropertyOptional({ example: '2025-01-01' })
  @IsDateString()
  @IsOptional()
  periodStart?: string;

  @ApiPropertyOptional({ example: '2025-12-31' })
  @IsDateString()
  @IsOptional()
  periodEnd?: string;

  @ApiPropertyOptional({ example: 'ID', description: 'ISO 3166-1 alpha-2' })
  @IsString()
  @MaxLength(8)
  @IsOptional()
  jurisdiction?: string;
}
