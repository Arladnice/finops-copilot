import { describe, expect, it } from "vitest";

import { parseBullRedisConnection } from "./exports.constants.js";

describe("parseBullRedisConnection", () => {
  it("parses local redis URL without TLS or auth", () => {
    expect(parseBullRedisConnection("redis://localhost:6379")).toEqual({
      host: "localhost",
      port: 6379,
      username: undefined,
      password: undefined,
      db: undefined,
      tls: undefined,
      maxRetriesPerRequest: null,
    });
  });

  it("parses cloud redis URL with username, encoded password, db, and TLS", () => {
    expect(parseBullRedisConnection("redis://default:p%40ss%2Fword@redis.example.com:12345/2")).toEqual({
      host: "redis.example.com",
      port: 12345,
      username: "default",
      password: "p@ss/word",
      db: 2,
      tls: undefined,
      maxRetriesPerRequest: null,
    });

    expect(parseBullRedisConnection("rediss://default:secret@tls.example.com:6380")).toEqual({
      host: "tls.example.com",
      port: 6380,
      username: "default",
      password: "secret",
      db: undefined,
      tls: {},
      maxRetriesPerRequest: null,
    });
  });
});
