import { type CreateExportRequest } from "@finops/shared";

export const EXPORTS_QUEUE_NAME = "transactions-export";
export const EXPORT_TTL_SECONDS = 15 * 60;
export const EXPORT_BATCH_SIZE = 2_000;

export interface ExportJobPayload {
  jobId: string;
  workspaceId: string;
  userId: string;
  filters: CreateExportRequest;
}

export interface ExportJobResult {
  rowCount: number;
  filename: string;
}

export function exportMetaKey(jobId: string): string {
  return `export:meta:${jobId}`;
}

export function exportCsvKey(jobId: string): string {
  return `export:csv:${jobId}`;
}

export function parseBullRedisConnection(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const isTls = parsed.protocol === "rediss:";

  return {
    host: parsed.hostname || "localhost",
    port: parsed.port ? Number(parsed.port) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: parsed.pathname && parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : undefined,
    tls: isTls ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}
