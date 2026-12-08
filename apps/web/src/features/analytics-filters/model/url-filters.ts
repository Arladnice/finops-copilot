import {
  type CustomerSegment,
  customerSegmentSchema,
  type SortDirection,
  sortDirectionSchema,
  type TransactionSortBy,
  transactionSortBySchema,
  type TransactionStatus,
  transactionStatusSchema,
} from "@finops/shared";

export type PeriodDaysOption = 7 | 14 | 30 | 90;

export interface WorkspaceUrlFilters {
  periodDays: PeriodDaysOption;
  segment: CustomerSegment | undefined;
  status: TransactionStatus | undefined;
  search: string;
  page: number;
  pageSize: 25 | 50 | 100;
  sortBy: TransactionSortBy;
  sortDir: SortDirection;
}

export const DEFAULT_WORKSPACE_FILTERS: WorkspaceUrlFilters = {
  periodDays: 30,
  segment: undefined,
  status: undefined,
  search: "",
  page: 1,
  pageSize: 50,
  sortBy: "occurredAt",
  sortDir: "desc",
};

const VALID_PERIODS = new Set<number>([7, 14, 30, 90]);
const VALID_PAGE_SIZES = new Set<number>([25, 50, 100]);

export function parseWorkspaceFilters(searchParams: URLSearchParams): WorkspaceUrlFilters {
  const rawPeriod = Number(searchParams.get("periodDays"));
  const periodDays: PeriodDaysOption = VALID_PERIODS.has(rawPeriod) ? (rawPeriod as PeriodDaysOption) : 30;

  const segParsed = customerSegmentSchema.safeParse(searchParams.get("segment"));
  const statusParsed = transactionStatusSchema.safeParse(searchParams.get("status"));
  const sortByParsed = transactionSortBySchema.safeParse(searchParams.get("sortBy"));
  const sortDirParsed = sortDirectionSchema.safeParse(searchParams.get("sortDir"));

  const rawPage = Number(searchParams.get("page"));
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const rawPageSize = Number(searchParams.get("pageSize"));
  const pageSize: 25 | 50 | 100 = VALID_PAGE_SIZES.has(rawPageSize) ? (rawPageSize as 25 | 50 | 100) : 50;

  const search = (searchParams.get("search") ?? "").trim().slice(0, 100);

  return {
    periodDays,
    segment: segParsed.success ? segParsed.data : undefined,
    status: statusParsed.success ? statusParsed.data : undefined,
    search,
    page,
    pageSize,
    sortBy: sortByParsed.success ? sortByParsed.data : "occurredAt",
    sortDir: sortDirParsed.success ? sortDirParsed.data : "desc",
  };
}

export function serializeWorkspaceFilters(filters: WorkspaceUrlFilters): string {
  const params = new URLSearchParams();
  if (filters.periodDays !== DEFAULT_WORKSPACE_FILTERS.periodDays) {
    params.set("periodDays", String(filters.periodDays));
  }
  if (filters.segment) {
    params.set("segment", filters.segment);
  }
  if (filters.status) {
    params.set("status", filters.status);
  }
  if (filters.search) {
    params.set("search", filters.search);
  }
  if (filters.page !== 1) {
    params.set("page", String(filters.page));
  }
  if (filters.pageSize !== DEFAULT_WORKSPACE_FILTERS.pageSize) {
    params.set("pageSize", String(filters.pageSize));
  }
  if (filters.sortBy !== DEFAULT_WORKSPACE_FILTERS.sortBy) {
    params.set("sortBy", filters.sortBy);
  }
  if (filters.sortDir !== DEFAULT_WORKSPACE_FILTERS.sortDir) {
    params.set("sortDir", filters.sortDir);
  }

  return params.toString();
}
