import { describe, expect, it } from "vitest";

import { type DailySegmentBucket, detectAnomaliesFromBuckets } from "./anomaly-detector.util.js";

describe("detectAnomaliesFromBuckets", () => {
  it("flags high failed_rate spike and ignores steady baseline days", () => {
    const buckets: DailySegmentBucket[] = [
      {
        date: "2026-12-01",
        segment: "ENTERPRISE",
        totalCount: 100,
        failedCount: 4,
        refundedCount: 2,
        paidCents: 200_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-02",
        segment: "ENTERPRISE",
        totalCount: 100,
        failedCount: 5,
        refundedCount: 2,
        paidCents: 195_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-03",
        segment: "ENTERPRISE",
        totalCount: 100,
        failedCount: 4,
        refundedCount: 1,
        paidCents: 210_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-04",
        segment: "ENTERPRISE",
        totalCount: 100,
        failedCount: 5,
        refundedCount: 2,
        paidCents: 205_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-05",
        segment: "ENTERPRISE",
        totalCount: 100,
        failedCount: 4,
        refundedCount: 2,
        paidCents: 198_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-06",
        segment: "ENTERPRISE",
        totalCount: 100,
        failedCount: 44,
        refundedCount: 2,
        paidCents: 95_000,
        topFailureCode: "3ds_challenge_timeout",
      },
    ];

    const failedAnomalies = detectAnomaliesFromBuckets(buckets, "failed_rate");
    expect(failedAnomalies).toHaveLength(1);
    expect(failedAnomalies[0]?.date).toBe("2026-12-06");
    expect(failedAnomalies[0]?.failureCode).toBe("3ds_challenge_timeout");
    expect(failedAnomalies[0]?.zScore).toBeGreaterThan(2.5);

    const dropAnomalies = detectAnomaliesFromBuckets(buckets, "revenue_drop");
    expect(dropAnomalies).toHaveLength(1);
    expect(dropAnomalies[0]?.date).toBe("2026-12-06");
  });

  it("ignores partial boundary days for revenue_drop", () => {
    const buckets: DailySegmentBucket[] = [
      {
        date: "2026-12-01",
        segment: "SMB",
        totalCount: 220,
        failedCount: 10,
        refundedCount: 5,
        paidCents: 100_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-02",
        segment: "SMB",
        totalCount: 230,
        failedCount: 11,
        refundedCount: 6,
        paidCents: 102_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-03",
        segment: "SMB",
        totalCount: 225,
        failedCount: 10,
        refundedCount: 5,
        paidCents: 101_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-04",
        segment: "SMB",
        totalCount: 215,
        failedCount: 9,
        refundedCount: 5,
        paidCents: 99_000,
        topFailureCode: "card_declined",
      },
      {
        date: "2026-12-05",
        segment: "SMB",
        totalCount: 110,
        failedCount: 5,
        refundedCount: 2,
        paidCents: 50_000,
        topFailureCode: "card_declined",
      },
    ];

    expect(detectAnomaliesFromBuckets(buckets, "revenue_drop")).toHaveLength(0);
  });
});
