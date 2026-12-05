import { HttpStatus, NotFoundException } from '@nestjs/common';
import { engineHttpException, failureReason } from './engine-error';

const axiosErr = (status?: number, detail?: string) => ({
  isAxiosError: true,
  response: status === undefined ? undefined : { status, data: { detail } },
});

describe('engineHttpException', () => {
  it.each([
    [400, HttpStatus.BAD_REQUEST, 'Potential prompt injection detected'],
    [403, HttpStatus.FORBIDDEN, 'Access denied to engagement x'],
    [429, HttpStatus.TOO_MANY_REQUESTS, 'Daily token budget exceeded'],
    [
      503,
      HttpStatus.SERVICE_UNAVAILABLE,
      'Generation disabled (kill switch: hard_stop).',
    ],
  ])('maps engine %i to %i and keeps the detail', (engine, api, detail) => {
    const err = engineHttpException(axiosErr(engine, detail))!;
    expect(err.getStatus()).toBe(api);
    expect(err.message).toBe(detail);
  });

  it('maps an upstream LLM failure (502) to a friendly 502', () => {
    const err = engineHttpException(axiosErr(502, 'LLM generation failed'))!;
    expect(err.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
    expect(err.message).toMatch(/try again/i);
  });

  it('treats a missing response as the engine being unreachable', () => {
    expect(engineHttpException(axiosErr())!.getStatus()).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  });

  it('passes Nest exceptions through and ignores unrelated errors', () => {
    const nest = new NotFoundException();
    expect(engineHttpException(nest)).toBe(nest);
    expect(engineHttpException(new TypeError('bug'))).toBeNull();
  });

  it('records rejections and outages under different audit reasons', () => {
    expect(failureReason(engineHttpException(axiosErr(400))!)).toBe(
      'query_rejected',
    );
    expect(failureReason(engineHttpException(axiosErr(503))!)).toBe(
      'service_unavailable',
    );
  });
});
