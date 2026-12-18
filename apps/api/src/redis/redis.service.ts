import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { Redis } from "ioredis";

import { getApiEnv } from "../common/env.js";

export const GZIP_STRING_PREFIX = "gz:";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const INCR_WITH_TTL_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 or redis.call("TTL", KEYS[1]) == -1 then
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
end
return current
`;

export async function encodeGzippedString(value: string): Promise<string> {
  const compressed = await gzipAsync(Buffer.from(value, "utf-8"));
  return `${GZIP_STRING_PREFIX}${compressed.toString("base64")}`;
}

export async function decodeGzippedString(stored: string): Promise<string> {
  if (!stored.startsWith(GZIP_STRING_PREFIX)) {
    return stored;
  }
  const payload = Buffer.from(stored.slice(GZIP_STRING_PREFIX.length), "base64");
  const decompressed = await gunzipAsync(payload);
  return decompressed.toString("utf-8");
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;

  constructor() {
    const { redisUrl } = getApiEnv();
    this.client = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
    });

    this.client.on("error", (err) => {
      this.logger.warn(`Redis connection error: ${err.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.client.ping();
      return res === "PONG";
    } catch {
      return false;
    }
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(key);
      if (!raw) {
        return null;
      }
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.client.set(key, JSON.stringify(value), "EX", ttlSeconds);
    } catch (error) {
      this.logger.warn(`Failed setting cache key ${key}: ${(error as Error).message}`);
    }
  }

  async setString(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.set(key, value, "EX", ttlSeconds);
  }

  async getString(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async setGzippedString(key: string, value: string, ttlSeconds: number): Promise<void> {
    const encoded = await encodeGzippedString(value);
    await this.client.set(key, encoded, "EX", ttlSeconds);
  }

  async getGzippedString(key: string): Promise<string | null> {
    const raw = await this.client.get(key);
    if (raw === null) {
      return null;
    }
    return decodeGzippedString(raw);
  }

  async getAndDelete(key: string): Promise<string | null> {
    try {
      return await this.client.getdel(key);
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (!message.includes("unknown command") && !message.includes("getdel")) {
        throw error;
      }

      const results = await this.client.multi().get(key).del(key).exec();
      const firstResult = results?.[0];
      if (!firstResult) {
        return null;
      }
      const [getErr, value] = firstResult;
      if (getErr) {
        throw getErr;
      }
      return typeof value === "string" ? value : null;
    }
  }

  async deleteKey(key: string): Promise<void> {
    await this.client.del(key);
  }

  async incrementWithTtl(key: string, ttlSeconds: number): Promise<number> {
    const count = await this.client.eval(INCR_WITH_TTL_LUA, 1, key, ttlSeconds);
    return Number(count);
  }
}
