import { describe, expect, it } from "vitest";

import { escapeCsvField, EXPORT_CSV_HEADER, formatTransactionCsvRow } from "./csv.util.js";

describe("CSV export utilities", () => {
  it("escapes quotes, commas, newlines, and neutralizes formula injection", () => {
    expect(escapeCsvField('Acme, "EU"')).toBe('"Acme, ""EU"""');
    expect(escapeCsvField("=SUM(A1:A10)")).toBe("'=SUM(A1:A10)");
    expect(escapeCsvField("plain_code")).toBe("plain_code");
  });

  it("formats transaction row matching CSV header columns", () => {
    expect(EXPORT_CSV_HEADER.split(",")).toHaveLength(7);
    const line = formatTransactionCsvRow({
      occurredAt: new Date("2026-12-08T10:15:00.000Z"),
      customerName: "Nordic Cloud #001",
      segment: "ENTERPRISE",
      amountCents: 425050,
      currency: "USD",
      status: "FAILED",
      failureCode: "3ds_challenge_timeout",
    });

    expect(line).toBe("2026-12-08T10:15:00.000Z,Nordic Cloud #001,ENTERPRISE,4250.50,USD,FAILED,3ds_challenge_timeout");
  });
});
