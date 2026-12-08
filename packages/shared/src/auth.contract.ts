import { z } from "zod";

import { workspaceRoleSchema } from "./common.contract.js";

export const loginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const refreshRequestSchema = z.object({
  refreshToken: z.string().min(10),
});
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;

export const workspaceMembershipDtoSchema = z.object({
  workspaceId: z.string().uuid(),
  workspaceName: z.string().min(1),
  workspaceSlug: z.string().min(1),
  role: workspaceRoleSchema,
  dailyAiQuota: z.number().int().positive(),
});
export type WorkspaceMembershipDto = z.infer<typeof workspaceMembershipDtoSchema>;

export const authUserDtoSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string().min(1),
  memberships: z.array(workspaceMembershipDtoSchema),
});
export type AuthUserDto = z.infer<typeof authUserDtoSchema>;

export const authTokensResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresInSec: z.number().int().positive(),
  user: authUserDtoSchema,
});
export type AuthTokensResponse = z.infer<typeof authTokensResponseSchema>;
