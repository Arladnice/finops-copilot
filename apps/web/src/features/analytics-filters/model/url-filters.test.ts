import { describe, expect, it } from "vitest";

import { DEFAULT_WORKSPACE_FILTERS, parseWorkspaceFilters, serializeWorkspaceFilters } from "./url-filters";

describe("workspace URL filters", () => {
  it("parses valid query params and falls back safely on invalid ones", () => {
    const params = new URLSearchParams(
      "periodDays=14&segment=ENTERPRISE&status=FAILED&search=Nordic&page=3&pageSize=100&sortBy=amountCents&sortDir=asc",
    );
    const parsed = parseWorkspaceFilters(params);
    expect(parsed).toEqual({
      periodDays: 14,
      segment: "ENTERPRISE",
      status: "FAILED",
      search: "Nordic",
      page: 3,
      pageSize: 100,
      sortBy: "amountCents",
      sortDir: "asc",
    });

    const invalid = parseWorkspaceFilters(new URLSearchParams("periodDays=999&page=-2&pageSize=77&segment=NOPE"));
    expect(invalid).toEqual(DEFAULT_WORKSPACE_FILTERS);
  });

  it("serializes only non-default values", () => {
    expect(serializeWorkspaceFilters(DEFAULT_WORKSPACE_FILTERS)).toBe("");

    const qs = serializeWorkspaceFilters({
      ...DEFAULT_WORKSPACE_FILTERS,
      periodDays: 7,
      status: "FAILED",
      page: 2,
    });
    expect(qs).toBe("periodDays=7&status=FAILED&page=2");
  });
});
