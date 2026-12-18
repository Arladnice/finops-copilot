import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  downloadExportCsv,
  enqueueTransactionsExport,
  fetchExportJobStatus,
} from "@entities/transaction/api/transactions-api";
import type { ExportJobDto } from "@finops/shared";
import { ApiError } from "@shared/api/http-client";

import { ExportCsvButton } from "./export-csv-button";

vi.mock("@entities/transaction/api/transactions-api", () => ({
  enqueueTransactionsExport: vi.fn(),
  fetchExportJobStatus: vi.fn(),
  downloadExportCsv: vi.fn(),
}));

const mockedEnqueue = vi.mocked(enqueueTransactionsExport);
const mockedFetchStatus = vi.mocked(fetchExportJobStatus);
const mockedDownload = vi.mocked(downloadExportCsv);

function makeExportJob(overrides: Partial<ExportJobDto> = {}): ExportJobDto {
  return {
    jobId: "job-1",
    workspaceId: "ws-1",
    status: "queued",
    progress: 0,
    rowCount: null,
    filename: null,
    error: null,
    createdAt: "2026-12-18T10:00:00.000Z",
    finishedAt: null,
    ...overrides,
  };
}

describe("ExportCsvButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("disables export button for VIEWER (canExport=false)", () => {
    render(<ExportCsvButton workspaceId="ws-1" filters={{ periodDays: 30 }} canExport={false} />);

    const button = screen.getByRole("button", { name: "Экспорт CSV" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mockedEnqueue).not.toHaveBeenCalled();
  });

  it("polls queued -> active -> completed and downloads CSV with AbortSignal", async () => {
    vi.useFakeTimers();
    const onExportCompleted = vi.fn();

    mockedEnqueue.mockResolvedValueOnce(
      makeExportJob({
        jobId: "job-42",
        status: "queued",
        progress: 0,
      }),
    );
    mockedFetchStatus
      .mockResolvedValueOnce(
        makeExportJob({
          jobId: "job-42",
          status: "active",
          progress: 50,
        }),
      )
      .mockResolvedValueOnce(
        makeExportJob({
          jobId: "job-42",
          status: "completed",
          progress: 100,
          rowCount: 42,
          filename: "transactions-ws-1.csv",
          finishedAt: "2026-12-18T10:00:02.000Z",
        }),
      );
    mockedDownload.mockResolvedValueOnce(undefined);

    render(
      <ExportCsvButton
        workspaceId="ws-1"
        filters={{ periodDays: 30, status: "FAILED" }}
        canExport
        onExportCompleted={onExportCompleted}
      />,
    );

    const button = screen.getByRole("button", { name: "Экспорт CSV" });
    fireEvent.click(button);

    // Enqueue resolves -> shows queued progress 0%
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("BullMQ: 0%")).toBeInTheDocument();
    expect(button).toBeDisabled();

    // First poll -> active 50%
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(screen.getByText("BullMQ: 50%")).toBeInTheDocument();

    // Second poll -> completed -> downloads and notifies callback
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(screen.getByText("Готово (42 строк)")).toBeInTheDocument();
    expect(button).toBeEnabled();
    expect(mockedDownload).toHaveBeenCalledTimes(1);
    expect(mockedDownload).toHaveBeenCalledWith("ws-1", "job-42", "transactions-ws-1.csv", expect.any(AbortSignal));
    expect(onExportCompleted).toHaveBeenCalledTimes(1);
  });

  it("displays failed job and API errors with role=alert in rose styling", async () => {
    vi.useFakeTimers();

    mockedEnqueue.mockResolvedValueOnce(
      makeExportJob({
        jobId: "job-fail",
        status: "queued",
        progress: 10,
      }),
    );
    mockedFetchStatus.mockResolvedValueOnce(
      makeExportJob({
        jobId: "job-fail",
        status: "failed",
        progress: 10,
        error: "Превышен лимит строк экспорта",
        finishedAt: "2026-12-18T10:00:01.000Z",
      }),
    );

    const { rerender } = render(<ExportCsvButton workspaceId="ws-1" filters={{ periodDays: 30 }} canExport />);

    fireEvent.click(screen.getByRole("button", { name: "Экспорт CSV" }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Превышен лимит строк экспорта");
    expect(alert.className).toContain("text-rose-400");
    expect(mockedDownload).not.toHaveBeenCalled();

    // Changing filters clears stale error alert
    rerender(<ExportCsvButton workspaceId="ws-1" filters={{ periodDays: 7 }} canExport />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Enqueue ApiError also renders role=alert
    mockedEnqueue.mockRejectedValueOnce(new ApiError(429, "Слишком много запросов на экспорт"));
    fireEvent.click(screen.getByRole("button", { name: "Экспорт CSV" }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Слишком много запросов на экспорт");
  });

  it("displays timeout alert when polling exceeds max attempts", async () => {
    vi.useFakeTimers();

    mockedEnqueue.mockResolvedValueOnce(
      makeExportJob({
        jobId: "job-slow",
        status: "active",
        progress: 25,
      }),
    );
    mockedFetchStatus.mockResolvedValue(
      makeExportJob({
        jobId: "job-slow",
        status: "active",
        progress: 25,
      }),
    );

    render(<ExportCsvButton workspaceId="ws-1" filters={{ periodDays: 90 }} canExport />);

    fireEvent.click(screen.getByRole("button", { name: "Экспорт CSV" }));

    for (let attempt = 0; attempt < 60; attempt += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
    }

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Таймаут ожидания экспорта. Попробуйте сузить фильтры.");
    expect(mockedDownload).not.toHaveBeenCalled();
  });

  it("clears stale completed status when filters change", async () => {
    mockedEnqueue.mockResolvedValueOnce(
      makeExportJob({
        jobId: "job-done",
        status: "completed",
        progress: 100,
        rowCount: 15,
        filename: "export.csv",
        finishedAt: "2026-12-18T10:00:01.000Z",
      }),
    );
    mockedDownload.mockResolvedValueOnce(undefined);

    const { rerender } = render(
      <ExportCsvButton workspaceId="ws-1" filters={{ periodDays: 30, segment: "ENTERPRISE" }} canExport />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Экспорт CSV" }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("Готово (15 строк)")).toBeInTheDocument();

    rerender(<ExportCsvButton workspaceId="ws-1" filters={{ periodDays: 30, segment: "SMB" }} canExport />);
    expect(screen.queryByText("Готово (15 строк)")).not.toBeInTheDocument();
  });

  it("aborts in-flight polling cleanly on unmount", async () => {
    vi.useFakeTimers();
    const onExportCompleted = vi.fn();
    let capturedSignal: AbortSignal | undefined;

    mockedEnqueue.mockImplementationOnce((_ws, _filters, signal) => {
      capturedSignal = signal;
      return Promise.resolve(
        makeExportJob({
          jobId: "job-abort",
          status: "queued",
          progress: 0,
        }),
      );
    });

    const { unmount } = render(
      <ExportCsvButton
        workspaceId="ws-1"
        filters={{ periodDays: 30 }}
        canExport
        onExportCompleted={onExportCompleted}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Экспорт CSV" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(capturedSignal?.aborted).toBe(false);

    // Unmount during poll sleep -> aborts signal and never fetches status or downloads
    unmount();
    expect(capturedSignal?.aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(mockedFetchStatus).not.toHaveBeenCalled();
    expect(mockedDownload).not.toHaveBeenCalled();
    expect(onExportCompleted).not.toHaveBeenCalled();
  });
});
