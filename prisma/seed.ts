import { PrismaClient, Role, EngagementStatus, AppMode } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding database...');

  // Create admin user
  const adminPasswordHash = await bcrypt.hash('admin123', 10);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@audit.local' },
    update: {},
    create: {
      email: 'admin@audit.local',
      name: 'System Admin',
      role: Role.ADMIN,
      passwordHash: adminPasswordHash,
    },
  });
  console.log(`  Admin user: ${admin.email} (id: ${admin.id})`);

  // Create audit manager
  const managerPasswordHash = await bcrypt.hash('manager123', 10);
  const manager = await prisma.user.upsert({
    where: { email: 'manager@audit.local' },
    update: {},
    create: {
      email: 'manager@audit.local',
      name: 'Audit Manager',
      role: Role.AUDIT_MANAGER,
      passwordHash: managerPasswordHash,
    },
  });
  console.log(`  Manager user: ${manager.email} (id: ${manager.id})`);

  // Create auditor
  const auditorPasswordHash = await bcrypt.hash('auditor123', 10);
  const auditor = await prisma.user.upsert({
    where: { email: 'auditor@audit.local' },
    update: {},
    create: {
      email: 'auditor@audit.local',
      name: 'John Auditor',
      role: Role.AUDITOR,
      passwordHash: auditorPasswordHash,
    },
  });
  console.log(`  Auditor user: ${auditor.email} (id: ${auditor.id})`);

  // Create viewer (read-only role, used by the role-isolation smoke tests)
  const viewerPasswordHash = await bcrypt.hash('viewer123', 10);
  const viewer = await prisma.user.upsert({
    where: { email: 'viewer@audit.local' },
    update: {},
    create: {
      email: 'viewer@audit.local',
      name: 'Read-only Viewer',
      role: Role.VIEWER,
      passwordHash: viewerPasswordHash,
    },
  });
  console.log(`  Viewer user: ${viewer.email} (id: ${viewer.id})`);

  // Create __global__ system engagement (container for external/shared knowledge base)
  await prisma.engagement.upsert({
    where: { id: '__global__' },
    update: {},
    create: {
      id: '__global__',
      name: 'Global Knowledge Base',
      mode: AppMode.AUDIT,
      status: EngagementStatus.ACTIVE,
      entityId: 'system',
    },
  });
  console.log('  System engagement: __global__ (external knowledge base)');

  // Create sample engagement
  const engagement = await prisma.engagement.upsert({
    where: { id: '00000000-0000-0000-0000-000000000001' },
    update: {},
    create: {
      id: '00000000-0000-0000-0000-000000000001',
      name: 'ISO 27001 Audit 2025',
      status: EngagementStatus.ACTIVE,
      entityId: 'acme-corp',
    },
  });
  console.log(`  Engagement: ${engagement.name} (id: ${engagement.id})`);

  // Add members to engagement
  const members = [admin, manager, auditor, viewer];
  for (const user of members) {
    await prisma.engagementMember.upsert({
      where: {
        userId_engagementId: {
          userId: user.id,
          engagementId: engagement.id,
        },
      },
      update: {},
      create: {
        userId: user.id,
        engagementId: engagement.id,
        role: user.role,
      },
    });
  }
  console.log(`  Added ${members.length} members to engagement`);

  console.log('Seeding complete.');
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
