export interface ExportCsvRowInput {
  occurredAt: Date;
  customerName: string;
  segment: string;
  amountCents: number;
  currency: string;
  status: string;
  failureCode: string | null;
}

export const EXPORT_CSV_HEADER = "occurred_at,customer_name,segment,amount_usd,currency,status,failure_code";

export function escapeCsvField(value: string): string {
  // Guard against spreadsheet formula injection and RFC-4180 special chars
  const neutralized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function formatTransactionCsvRow(row: ExportCsvRowInput): string {
  const fields = [
    row.occurredAt.toISOString(),
    row.customerName,
    row.segment,
    (row.amountCents / 100).toFixed(2),
    row.currency,
    row.status,
    row.failureCode ?? "",
  ];
  return fields.map(escapeCsvField).join(",");
}
