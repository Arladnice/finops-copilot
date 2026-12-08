import { randomUUID } from "node:crypto";

import { SignJWT, jwtVerify } from "jose";

import { getApiEnv } from "../common/env.js";

import type { AccessTokenClaims, RefreshTokenClaims } from "./auth.types.js";

function encodeSecret(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signAccessToken(userId: string, email: string): Promise<string> {
  const { jwtAccessSecret, accessTokenTtlSec } = getApiEnv();
  return new SignJWT({ email, tokenType: "access" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${accessTokenTtlSec}s`)
    .sign(encodeSecret(jwtAccessSecret));
}

export async function signRefreshToken(
  userId: string,
  jti: string = randomUUID(),
): Promise<{ token: string; jti: string }> {
  const { jwtRefreshSecret, refreshTokenTtlSec } = getApiEnv();
  const token = await new SignJWT({ tokenType: "refresh" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${refreshTokenTtlSec}s`)
    .sign(encodeSecret(jwtRefreshSecret));

  return { token, jti };
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const { jwtAccessSecret } = getApiEnv();
  const { payload } = await jwtVerify(token, encodeSecret(jwtAccessSecret), {
    algorithms: ["HS256"],
  });

  if (typeof payload.sub !== "string" || typeof payload.email !== "string" || payload.tokenType !== "access") {
    throw new Error("Invalid access token claims");
  }

  return {
    sub: payload.sub,
    email: payload.email,
    tokenType: "access",
  };
}

export async function verifyRefreshToken(token: string): Promise<RefreshTokenClaims> {
  const { jwtRefreshSecret } = getApiEnv();
  const { payload } = await jwtVerify(token, encodeSecret(jwtRefreshSecret), {
    algorithms: ["HS256"],
  });

  if (typeof payload.sub !== "string" || typeof payload.jti !== "string" || payload.tokenType !== "refresh") {
    throw new Error("Invalid refresh token claims");
  }

  return {
    sub: payload.sub,
    jti: payload.jti,
    tokenType: "refresh",
  };
}
