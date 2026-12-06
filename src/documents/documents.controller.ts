import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Request,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiQuery,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';
import { CorpusScope, Role } from '@prisma/client';
import { DocumentsService, UploadedDocumentFile } from './documents.service';
import { CreateDocumentDto } from './dto/create-document.dto';
import { UpdateDocumentDto } from './dto/update-document.dto';
import { UploadDocumentDto } from './dto/upload-document.dto';
import { RefreshStatusDto } from './dto/refresh-status.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../policy/casl-ability.factory';

/** Matches the engine's MAX_UPLOAD_SIZE_MB default. */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const uploadBody = {
  schema: {
    type: 'object',
    required: ['file'],
    properties: {
      file: { type: 'string', format: 'binary' },
      engagementId: { type: 'string' },
      title: { type: 'string' },
      docType: { type: 'string' },
      confidentiality: { type: 'string' },
      controlId: { type: 'string' },
      periodStart: { type: 'string', format: 'date' },
      periodEnd: { type: 'string', format: 'date' },
      jurisdiction: { type: 'string' },
    },
  },
};

function authUser(req: any): AuthUser {
  return { id: req.user.id, email: req.user.email, role: req.user.role };
}

@ApiTags('documents')
@Controller('documents')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @ApiOperation({
    summary: 'Upload a file to an engagement and send it for indexing',
  })
  upload(
    @UploadedFile() file: UploadedDocumentFile,
    @Body() dto: UploadDocumentDto,
    @Request() req: any,
  ) {
    return this.documentsService.upload(file, dto, authUser(req));
  }

  @Post()
  @ApiOperation({ summary: 'Register document metadata (no file)' })
  create(@Body() dto: CreateDocumentDto, @Request() req: any) {
    return this.documentsService.create(dto, authUser(req));
  }

  @Get()
  @ApiOperation({ summary: 'List documents with filters' })
  @ApiQuery({ name: 'engagementId', required: false })
  @ApiQuery({ name: 'corpusScope', required: false, enum: CorpusScope })
  @ApiQuery({ name: 'docType', required: false })
  @ApiQuery({ name: 'framework', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findAll(
    @Request() req: any,
    @Query('engagementId') engagementId?: string,
    @Query('corpusScope') corpusScope?: CorpusScope,
    @Query('docType') docType?: string,
    @Query('framework') framework?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.documentsService.findAll(
      {
        engagementId,
        corpusScope,
        docType,
        framework,
        search,
        page: page ? parseInt(page, 10) : 1,
        limit: limit ? Math.min(parseInt(limit, 10), 200) : 20,
      },
      authUser(req),
    );
  }

  @Get('my-uploads')
  @ApiOperation({
    summary:
      "The caller's uploads still indexing or finished in the last 30 minutes",
  })
  findMyUploads(@Request() req: any) {
    return this.documentsService.findMyUploads(authUser(req));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get document by ID' })
  findOne(@Param('id') id: string, @Request() req: any) {
    return this.documentsService.findOne(id, authUser(req));
  }

  @Post('refresh-status')
  @ApiOperation({
    summary:
      'Refresh the indexing status of several documents in one request (UI polling)',
  })
  refreshStatuses(@Body() dto: RefreshStatusDto, @Request() req: any) {
    return this.documentsService.refreshIngestionStatuses(
      dto.ids,
      authUser(req),
    );
  }

  @Post(':id/refresh-status')
  @ApiOperation({ summary: 'Refresh the indexing status from the RAG engine' })
  refreshStatus(@Param('id') id: string, @Request() req: any) {
    return this.documentsService.refreshIngestionStatus(id, authUser(req));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update document metadata' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateDocumentDto,
    @Request() req: any,
  ) {
    return this.documentsService.update(id, dto, authUser(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete document and its indexed copy' })
  remove(@Param('id') id: string, @Request() req: any) {
    return this.documentsService.remove(id, authUser(req));
  }

  // ── Admin-only: External Knowledge Base ─────────────────────────────────

  @Post('global/upload')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @ApiOperation({
    summary: 'Upload a file to the shared knowledge base (admin only)',
  })
  uploadGlobal(
    @UploadedFile() file: UploadedDocumentFile,
    @Body() dto: UploadDocumentDto,
    @Request() req: any,
  ) {
    return this.documentsService.upload(
      file,
      dto,
      authUser(req),
      CorpusScope.GLOBAL,
    );
  }

  @Post('global')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Register global document metadata (admin only, no file)',
  })
  createGlobal(@Body() dto: CreateDocumentDto, @Request() req: any) {
    return this.documentsService.create(
      { ...dto, corpusScope: CorpusScope.GLOBAL },
      authUser(req),
    );
  }

  @Delete('global/:id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Delete a document from the global knowledge base (admin only)',
  })
  removeGlobal(@Param('id') id: string, @Request() req: any) {
    return this.documentsService.remove(id, authUser(req));
  }
}
