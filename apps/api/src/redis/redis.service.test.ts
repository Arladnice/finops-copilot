import { describe, expect, it, vi } from "vitest";

import { decodeGzippedString, encodeGzippedString, GZIP_STRING_PREFIX, RedisService } from "./redis.service.js";

describe("Redis gzip string helpers", () => {
  it("compresses CSV content asynchronously with gz: prefix and restores UTF-8 lossless", async () => {
    const csvHeader = "\uFEFFoccurred_at,customer_name,segment,amount_usd,currency,status,failure_code\n";
    const row = "2026-12-10T10:00:00.000Z,ООО ФинОпс Тест,ENTERPRISE,1250.00,USD,PAID,\n";
    const original = csvHeader + row.repeat(200);

    const encoded = await encodeGzippedString(original);
    expect(encoded.startsWith(GZIP_STRING_PREFIX)).toBe(true);
    expect(encoded.length).toBeLessThan(original.length / 4);
    expect(await decodeGzippedString(encoded)).toBe(original);
  });

  it("keeps backward compatibility for legacy uncompressed strings", async () => {
    const plainCsv = "\uFEFFoccurred_at,customer_name\n2026-12-10,Acme\n";
    expect(await decodeGzippedString(plainCsv)).toBe(plainCsv);
  });

  it("round-trips gzipped strings asynchronously through RedisService", async () => {
    const service = new RedisService();
    const store = new Map<string, string>();
    const internal = service as unknown as {
      client: {
        set: (key: string, value: string, mode: string, ttl: number) => Promise<string>;
        get: (key: string) => Promise<string | null>;
        disconnect: () => void;
      };
    };

    const setSpy = vi.spyOn(internal.client, "set").mockImplementation((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve("OK");
    });
    vi.spyOn(internal.client, "get").mockImplementation((key: string) => Promise.resolve(store.get(key) ?? null));

    const payload = "col1,col2\n" + "value1,значение2\n".repeat(50);
    await service.setGzippedString("export:csv:test-1", payload, 900);

    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(store.get("export:csv:test-1")?.startsWith(GZIP_STRING_PREFIX)).toBe(true);
    expect(await service.getGzippedString("export:csv:test-1")).toBe(payload);
    expect(await service.getGzippedString("export:csv:missing")).toBeNull();

    internal.client.disconnect();
  });
});

describe("RedisService atomic helpers", () => {
  it("uses atomic Lua eval in incrementWithTtl", async () => {
    const service = new RedisService();
    const internal = service as unknown as {
      client: { eval: (...args: unknown[]) => Promise<unknown>; disconnect: () => void };
    };
    const evalSpy = vi.spyOn(internal.client, "eval").mockResolvedValue(3);

    const count = await service.incrementWithTtl("quota:ws:1:2026-12-15", 86_400);
    expect(count).toBe(3);
    expect(evalSpy).toHaveBeenCalledTimes(1);
    expect(evalSpy.mock.calls[0]?.[1]).toBe(1);
    expect(evalSpy.mock.calls[0]?.[2]).toBe("quota:ws:1:2026-12-15");
    expect(evalSpy.mock.calls[0]?.[3]).toBe(86_400);

    internal.client.disconnect();
  });

  it("falls back to multi().get().del() when GETDEL is unsupported", async () => {
    const service = new RedisService();
    const execMock = vi.fn().mockResolvedValue([
      [null, "1"],
      [null, 1],
    ]);
    const multiChain = {
      get: vi.fn().mockReturnThis(),
      del: vi.fn().mockReturnThis(),
      exec: execMock,
    };
    const internal = service as unknown as {
      client: {
        getdel: (key: string) => Promise<string | null>;
        multi: () => typeof multiChain;
        disconnect: () => void;
      };
    };

    vi.spyOn(internal.client, "getdel").mockRejectedValue(new Error("ERR unknown command 'getdel'"));
    const multiSpy = vi.spyOn(internal.client, "multi").mockReturnValue(multiChain);

    const value = await service.getAndDelete("refresh:user-1:jti-1");
    expect(value).toBe("1");
    expect(multiSpy).toHaveBeenCalledTimes(1);
    expect(multiChain.get).toHaveBeenCalledWith("refresh:user-1:jti-1");
    expect(multiChain.del).toHaveBeenCalledWith("refresh:user-1:jti-1");

    internal.client.disconnect();
  });
});
