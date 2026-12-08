import { describe, expect, it } from "vitest";

import { getClientEnv } from "./env";

describe("getClientEnv", () => {
  it("falls back to local API URL when unset", () => {
    expect(getClientEnv(undefined).apiUrl).toBe("http://localhost:4000/api");
  });

  it("validates custom API URL", () => {
    expect(getClientEnv("https://api.example.com/api").apiUrl).toBe("https://api.example.com/api");
  });
});
