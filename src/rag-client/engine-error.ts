import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ABSTAIN_REASONS, AbstainReason } from '../constants/rag.constants';

/**
 * Translate a failed RAG-engine call into the HTTP error the client should
 * see. Without this every engine error (prompt-injection rejection, kill
 * switch, LLM outage) reached the user as "500 Internal server error".
 * Returns null for errors that did not come from the engine.
 */
export function engineHttpException(err: unknown): HttpException | null {
  if (err instanceof HttpException) return err;
  const anyErr = err as any;
  if (!anyErr?.isAxiosError) return null;

  const status: number | undefined = anyErr.response?.status;
  const detail = anyErr.response?.data?.detail;
  const message = typeof detail === 'string' ? detail : undefined;

  if (status === undefined) {
    return new ServiceUnavailableException(
      'The document search service is unreachable. Try again shortly.',
    );
  }
  if (status === 400 || status === 422) {
    return new BadRequestException(
      message ?? 'The question was rejected by the input safety check.',
    );
  }
  if (status === 401) {
    // Service token mismatch between API and engine: a configuration fault,
    // not something the user can fix.
    return new BadGatewayException(
      'The document search service rejected this server. Contact an administrator.',
    );
  }
  if (status === 403) {
    return new ForbiddenException(message ?? 'Access denied');
  }
  if (status === 429) {
    return new HttpException(
      message ?? 'Daily usage budget reached for this engagement.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  if (status === 503) {
    return new ServiceUnavailableException(
      message ?? 'The assistant is temporarily disabled.',
    );
  }
  return new BadGatewayException(
    'The AI service could not answer right now. Try again in a minute.',
  );
}

/** Audit-trail reason recorded for a query that failed with *err*. */
export function failureReason(err: HttpException): AbstainReason {
  return err.getStatus() === HttpStatus.BAD_REQUEST
    ? ABSTAIN_REASONS.QUERY_REJECTED
    : ABSTAIN_REASONS.SERVICE_UNAVAILABLE;
}
