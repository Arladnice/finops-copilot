import { type AnomalyItem, type AnomalyMetric, type AnomalySeverity, type CustomerSegment } from "@finops/shared";

export interface DailySegmentBucket {
  date: string;
  segment: CustomerSegment;
  totalCount: number;
  failedCount: number;
  refundedCount: number;
  paidCents: number;
  topFailureCode: string | null;
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function robustStats(values: number[], minScale: number): { baseline: number; scale: number } {
  const med = median(values);
  const mad = median(values.map((v) => Math.abs(v - med)));
  return { baseline: med, scale: Math.max(1.4826 * mad, minScale) };
}

function classifySeverity(absZScore: number): AnomalySeverity {
  if (absZScore >= 4.0) {
    return "high";
  }
  if (absZScore >= 2.8) {
    return "medium";
  }
  return "low";
}

function detectRateAnomalies(params: {
  rows: DailySegmentBucket[];
  segment: CustomerSegment;
  metric: "failed_rate" | "refund_rate";
  minScale: number;
  getCount: (row: DailySegmentBucket) => number;
  formatDescription: (row: DailySegmentBucket, current: number, baseline: number) => string;
}): AnomalyItem[] {
  const rates = params.rows.map((r) => Number(((params.getCount(r) / r.totalCount) * 100).toFixed(2)));
  const { baseline, scale } = robustStats(rates, params.minScale);
  const results: AnomalyItem[] = [];

  for (let i = 0; i < params.rows.length; i += 1) {
    const row = params.rows[i];
    const current = rates[i];
    if (!row || current === undefined) continue;

    const zScore = (current - baseline) / scale;
    if (zScore >= 2.5 && current - baseline >= 5.0 && current > baseline * 1.8) {
      const roundedBase = Number(baseline.toFixed(2));
      results.push({
        date: row.date,
        metric: params.metric,
        segment: params.segment,
        failureCode: params.metric === "failed_rate" ? row.topFailureCode : null,
        currentValue: current,
        baselineValue: roundedBase,
        zScore: Number(zScore.toFixed(2)),
        severity: classifySeverity(zScore),
        description: params.formatDescription(row, current, roundedBase),
      });
    }
  }

  return results;
}

export function detectAnomaliesFromBuckets(buckets: DailySegmentBucket[], metricFilter?: AnomalyMetric): AnomalyItem[] {
  const bySegment = new Map<CustomerSegment, DailySegmentBucket[]>();
  for (const bucket of buckets) {
    const existing = bySegment.get(bucket.segment) ?? [];
    existing.push(bucket);
    bySegment.set(bucket.segment, existing);
  }

  const anomalies: AnomalyItem[] = [];

  for (const [segment, rows] of bySegment.entries()) {
    const validRows = rows.filter((r) => r.totalCount >= 10);
    if (validRows.length < 4) {
      continue;
    }

    if (!metricFilter || metricFilter === "failed_rate") {
      anomalies.push(
        ...detectRateAnomalies({
          rows: validRows,
          segment,
          metric: "failed_rate",
          minScale: 1.5,
          getCount: (r) => r.failedCount,
          formatDescription: (r, cur, base) =>
            `Всплеск отказов в ${segment}: ${cur}% против нормы ${base}%${r.topFailureCode ? ` (код: ${r.topFailureCode})` : ""}`,
        }),
      );
    }

    if (!metricFilter || metricFilter === "refund_rate") {
      anomalies.push(
        ...detectRateAnomalies({
          rows: validRows,
          segment,
          metric: "refund_rate",
          minScale: 1.2,
          getCount: (r) => r.refundedCount,
          formatDescription: (_r, cur, base) => `Аномальный рост возвратов в ${segment}: ${cur}% против нормы ${base}%`,
        }),
      );
    }

    if (!metricFilter || metricFilter === "revenue_drop") {
      // Ignore incomplete UTC boundary days when evaluating absolute daily revenue drops
      const medianCount = median(validRows.map((r) => r.totalCount));
      const fullDayRows = validRows.filter((r) => r.totalCount >= medianCount * 0.65);
      if (fullDayRows.length >= 4) {
        const revenues = fullDayRows.map((r) => Math.round(r.paidCents / 100));
        const { baseline, scale } = robustStats(revenues, Math.max(median(revenues) * 0.08, 100));
        for (let i = 0; i < fullDayRows.length; i += 1) {
          const row = fullDayRows[i];
          const current = revenues[i];
          if (!row || current === undefined) continue;
          const zScore = (baseline - current) / scale;
          if (zScore >= 2.2 && current < baseline * 0.72) {
            const roundedBase = Math.round(baseline);
            anomalies.push({
              date: row.date,
              metric: "revenue_drop",
              segment,
              failureCode: row.topFailureCode,
              currentValue: current,
              baselineValue: roundedBase,
              zScore: Number(zScore.toFixed(2)),
              severity: classifySeverity(zScore),
              description: `Просадка выручки в ${segment}: $${current.toLocaleString("en-US")} против нормы $${roundedBase.toLocaleString("en-US")}`,
            });
          }
        }
      }
    }
  }

  return anomalies.sort((a, b) => b.zScore - a.zScore || b.date.localeCompare(a.date));
}
