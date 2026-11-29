import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuditTrailController } from './audit-trail.controller';
import { AuditTrailService } from './audit-trail.service';
import { PolicyService } from '../policy/policy.service';

function setup(memberOf: string[]) {
  const service = {
    findQueries: jest.fn().mockResolvedValue({ data: [], meta: {} }),
    findQueryById: jest
      .fn()
      .mockResolvedValue({ id: 'q1', engagementId: 'eng-other' }),
    exportQueries: jest.fn().mockResolvedValue([]),
  } as unknown as jest.Mocked<AuditTrailService>;
  const policy = {
    getEngagementFilters: jest
      .fn()
      .mockResolvedValue({ engagementIds: memberOf }),
  } as unknown as jest.Mocked<PolicyService>;
  return {
    controller: new AuditTrailController(service, policy),
    service,
    policy,
  };
}

const auditor = { user: { id: 'u1', role: Role.AUDITOR } };
const admin = { user: { id: 'a1', role: Role.ADMIN } };

describe('AuditTrailController scoping', () => {
  it('limits non-admin listings to the engagements they belong to', async () => {
    const { controller, service } = setup(['eng-1']);
    await controller.findQueries(auditor);
    expect(service.findQueries).toHaveBeenCalledWith(
      expect.objectContaining({ allowedEngagementIds: ['eng-1'] }),
    );
  });

  it('does not restrict admins', async () => {
    const { controller, service, policy } = setup([]);
    await controller.findQueries(admin);
    expect(policy.getEngagementFilters).not.toHaveBeenCalled();
    expect(service.findQueries).toHaveBeenCalledWith(
      expect.objectContaining({ allowedEngagementIds: undefined }),
    );
  });

  it('parses the abstained filter', async () => {
    const { controller, service } = setup(['eng-1']);
    await controller.findQueries(auditor, 'eng-1', undefined, 'true');
    expect(service.findQueries).toHaveBeenCalledWith(
      expect.objectContaining({ engagementId: 'eng-1', abstained: true }),
    );
  });

  it('refuses a query log from an engagement the caller is not on', async () => {
    const { controller } = setup(['eng-1']);
    await expect(
      controller.findQueryById(auditor, 'q1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('scopes exports for non-admins', async () => {
    const { controller, service } = setup(['eng-1']);
    const res = {
      json: jest.fn(),
      setHeader: jest.fn(),
      send: jest.fn(),
    } as any;
    await controller.exportQueries(auditor, undefined, undefined, 'json', res);
    expect(service.exportQueries).toHaveBeenCalledWith(
      expect.objectContaining({ allowedEngagementIds: ['eng-1'] }),
    );
  });
});

describe('AuditTrailService query filter', () => {
  function serviceWith(findMany = jest.fn().mockResolvedValue([])) {
    const prisma = {
      queryLog: { findMany, count: jest.fn().mockResolvedValue(0) },
    } as any;
    return { service: new AuditTrailService(prisma), findMany };
  }

  it('returns nothing when a non-admin asks for an engagement outside their list', async () => {
    const { service, findMany } = serviceWith();
    await service.findQueries({
      engagementId: 'eng-x',
      allowedEngagementIds: ['eng-1'],
    });
    expect(findMany.mock.calls[0][0].where).toEqual({
      engagementId: { in: [] },
    });
  });

  it('combines allowed engagements with the abstained flag', async () => {
    const { service, findMany } = serviceWith();
    await service.findQueries({
      allowedEngagementIds: ['eng-1', 'eng-2'],
      abstained: true,
    });
    expect(findMany.mock.calls[0][0].where).toEqual({
      engagementId: { in: ['eng-1', 'eng-2'] },
      abstained: true,
    });
  });
});
