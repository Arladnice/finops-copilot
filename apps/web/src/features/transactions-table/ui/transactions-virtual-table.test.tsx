import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TransactionModel } from "@finops/shared";

import { TransactionsVirtualTable } from "./transactions-virtual-table";

const SAMPLE_ITEMS: TransactionModel[] = [
  {
    id: "tx-1",
    customerId: "cust-1",
    customerName: "Acme Corp",
    segment: "ENTERPRISE",
    amount: 1250,
    currency: "USD",
    status: "FAILED",
    failureCode: "3ds_challenge_timeout",
    occurredAt: new Date("2026-12-10T10:15:00.000Z"),
  },
  {
    id: "tx-2",
    customerId: "cust-2",
    customerName: "Globex LLC",
    segment: "SMB",
    amount: 450,
    currency: "USD",
    status: "PAID",
    failureCode: null,
    occurredAt: new Date("2026-12-11T12:30:00.000Z"),
  },
];

function createDefaultProps(overrides: Partial<Parameters<typeof TransactionsVirtualTable>[0]> = {}) {
  return {
    items: SAMPLE_ITEMS,
    total: 120,
    page: 1,
    pageSize: 50 as const,
    totalPages: 3,
    statusFilter: undefined,
    searchQuery: "",
    sortBy: "occurredAt" as const,
    sortDir: "desc" as const,
    isLoading: false,
    onChangeStatus: vi.fn(),
    onChangeSearch: vi.fn(),
    onChangeSort: vi.fn(),
    onChangePage: vi.fn(),
    onChangePageSize: vi.fn(),
    ...overrides,
  };
}

describe("TransactionsVirtualTable", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(430);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("cancels pending debounced search when searchQuery changes externally and skips no-op updates", () => {
    vi.useFakeTimers();
    const onChangeSearch = vi.fn();
    const props = createDefaultProps({ searchQuery: "initial", onChangeSearch });

    const { rerender } = render(<TransactionsVirtualTable {...props} />);
    const searchInput = screen.getByRole("searchbox", { name: "Поиск транзакций" });

    // No-op whitespace change around the same searchQuery should not trigger onChangeSearch
    fireEvent.change(searchInput, { target: { value: "  initial  " } });
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onChangeSearch).not.toHaveBeenCalled();

    // User types a new query, then external searchQuery updates before 300ms debounce elapses
    fireEvent.change(searchInput, { target: { value: "stale-typed-query" } });
    act(() => {
      vi.advanceTimersByTime(150);
    });

    rerender(<TransactionsVirtualTable {...props} searchQuery="3ds_challenge_timeout" />);
    expect(searchInput).toHaveValue("3ds_challenge_timeout");

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onChangeSearch).not.toHaveBeenCalled();

    // Normal debounced search still works
    fireEvent.change(searchInput, { target: { value: "  Acme  " } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onChangeSearch).toHaveBeenCalledTimes(1);
    expect(onChangeSearch).toHaveBeenCalledWith("Acme");
  });

  it("shows loading indicator and dims body rows when isLoading is true with existing rows", () => {
    const props = createDefaultProps({ isLoading: true });
    const { container } = render(<TransactionsVirtualTable {...props} />);

    expect(container.querySelector("section")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Обновление...");
    expect(container.querySelector("tbody")?.className).toContain("opacity-60");
    expect(screen.getByText("Acme Corp")).toBeInTheDocument();
  });

  it("shows out-of-range hint and lets the user reset back to page 1", () => {
    const onChangePage = vi.fn();
    const props = createDefaultProps({
      items: [],
      total: 120,
      page: 99,
      totalPages: 3,
      isLoading: false,
      onChangePage,
    });

    render(<TransactionsVirtualTable {...props} />);

    expect(screen.getByText(/Страница 99 вне диапазона \(доступно: 3\)/)).toBeInTheDocument();
    const resetButton = screen.getByRole("button", { name: "Вернуться на страницу 1" });
    fireEvent.click(resetButton);
    expect(onChangePage).toHaveBeenCalledWith(1);
  });

  it("exposes explicit ARIA table/row roles and aria-rowcount/aria-rowindex on virtualized rows", () => {
    const props = createDefaultProps({
      page: 2,
      pageSize: 50,
      total: 120,
    });

    render(<TransactionsVirtualTable {...props} />);

    const table = screen.getByRole("table", { name: "Таблица транзакций" });
    expect(table).toHaveAttribute("aria-rowcount", "121");

    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveAttribute("aria-rowindex", "1");
    expect(rows[1]).toHaveAttribute("aria-rowindex", "52");
    expect(rows[2]).toHaveAttribute("aria-rowindex", "53");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(6);
    expect(within(rows[1]!).getAllByRole("cell")).toHaveLength(6);
  });
});
