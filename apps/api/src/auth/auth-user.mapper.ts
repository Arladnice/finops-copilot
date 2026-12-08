import { type AuthUserDto } from "@finops/shared";
import { type Prisma } from "@prisma/client";

import { type PrismaService } from "../prisma/prisma.service.js";

export type UserWithMemberships = Prisma.UserGetPayload<{
  include: {
    memberships: {
      include: { workspace: true };
    };
  };
}>;

export function mapUserToAuthDto(user: UserWithMemberships): AuthUserDto {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    memberships: user.memberships.map((m) => ({
      workspaceId: m.workspaceId,
      workspaceName: m.workspace.name,
      workspaceSlug: m.workspace.slug,
      role: m.role,
      dailyAiQuota: m.workspace.dailyAiQuota,
    })),
  };
}

export async function findUserWithMemberships(
  prisma: PrismaService,
  where: { id: string } | { email: string },
): Promise<UserWithMemberships | null> {
  return prisma.user.findUnique({
    where,
    include: {
      memberships: {
        include: { workspace: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
}
