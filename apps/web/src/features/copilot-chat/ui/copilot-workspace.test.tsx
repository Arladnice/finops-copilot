import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AgentRunDto } from "@finops/shared";

import { CopilotWorkspace, type CopilotWorkspaceProps } from "./copilot-workspace";

const mockSession = {
  canRunCopilot: true,
  role: "OWNER" as "OWNER" | "ANALYST" | "VIEWER",
};

vi.mock("@entities/session/model/useSession", () => ({
  useSession: () => mockSession,
}));

const SAMPLE_RUNS: AgentRunDto[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    workspaceId: "22222222-2222-4222-8222-222222222222",
    userId: "33333333-3333-4333-8333-333333333333",
    prompt: "Почему выросли отказы в Enterprise?",
    status: "COMPLETED",
    totalTokens: 1240,
    durationMs: 1850,
    summary: "### Итог\nПричина — `3ds_challenge_timeout`.",
    createdAt: "2026-12-15T10:15:00.000Z",
    finishedAt: "2026-12-15T10:15:02.000Z",
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    workspaceId: "22222222-2222-4222-8222-222222222222",
    userId: "33333333-3333-4333-8333-333333333333",
    prompt: "Проверь возвраты Pro Monthly",
    status: "FAILED",
    totalTokens: 0,
    durationMs: 420,
    summary: null,
    createdAt: "2026-12-15T09:10:00.000Z",
    finishedAt: "2026-12-15T09:10:01.000Z",
  },
];

function createProps(overrides: Partial<CopilotWorkspaceProps> = {}): CopilotWorkspaceProps {
  return {
    prompt: "Почему выросли отказы в Enterprise?",
    status: "completed",
    activeRunId: SAMPLE_RUNS[0]!.id,
    steps: [
      {
        id: "step-1",
        label: "Поиск аномалий",
        toolName: "detect_anomalies",
        argsPreview: '{"lookbackDays":14}',
        argsFull: '{\n  "lookbackDays": 14,\n  "metric": "failed_rate"\n}',
        durationMs: 215,
        status: "done",
      },
    ],
    widgets: [],
    streamedText: "### Итоги расследования\n\nВыявлена **аномалия** по коду `3ds_challenge_timeout`.",
    errorMessage: null,
    remainingQuota: 49,
    dailyAiQuota: 50,
    llmMode: "openai_compatible",
    llmModel: "gemini-3.5-flash-lite",
    recentRuns: SAMPLE_RUNS,
    totalRuns: 8,
    hasMoreRuns: true,
    isLoadingHistory: false,
    isLoadingMoreRuns: false,
    isFallbackUsed: true,
    lastRunDurationMs: 1850,
    lastRunTokens: 1240,
    onChangePrompt: vi.fn(),
    onStartRun: vi.fn().mockResolvedValue(undefined),
    onStopRun: vi.fn().mockResolvedValue(undefined),
    onSelectRun: vi.fn().mockResolvedValue(undefined),
    onLoadMoreRuns: vi.fn().mockResolvedValue(undefined),
    onDeleteRun: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("CopilotWorkspace", () => {
  it("renders markdown report, fallback badge, expandable steps, and history controls", async () => {
    mockSession.canRunCopilot = true;
    mockSession.role = "OWNER";

    const props = createProps();
    render(<CopilotWorkspace {...props} />);

    expect(screen.getByRole("heading", { level: 3, name: "Итоги расследования" })).toBeInTheDocument();
    expect(screen.getByText("3ds_challenge_timeout").tagName).toBe("CODE");
    expect(screen.getByText("Fallback → Demo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Копировать" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Скачать .md" })).toBeInTheDocument();

    const stepButton = screen.getByRole("button", { name: /detect_anomalies/i });
    expect(stepButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(stepButton);
    expect(stepButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/"metric": "failed_rate"/)).toBeInTheDocument();

    expect(screen.getByText("Показано 2 из 8")).toBeInTheDocument();
    const activeRunBtn = screen.getByRole("button", { name: /Почему выросли отказы в Enterprise\?/i });
    expect(activeRunBtn).toHaveAttribute("aria-current", "true");

    fireEvent.click(screen.getByRole("button", { name: "Показать ещё" }));
    expect(props.onLoadMoreRuns).toHaveBeenCalledTimes(1);

    const deleteButtons = screen.getAllByRole("button", { name: "Удалить запуск" });
    expect(deleteButtons).toHaveLength(2);
    fireEvent.click(deleteButtons[0]!);
    await waitFor(() => {
      expect(props.onDeleteRun).toHaveBeenCalledWith(SAMPLE_RUNS[0]!.id);
    });
  });

  it("submits prompt on Ctrl+Enter and hides delete buttons for VIEWER", () => {
    mockSession.canRunCopilot = true;
    mockSession.role = "ANALYST";

    const onStartRun = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<CopilotWorkspace {...createProps({ onStartRun })} />);

    const textarea = screen.getByLabelText("Запрос к AI Copilot");
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onStartRun).toHaveBeenCalledWith("Почему выросли отказы в Enterprise?");

    mockSession.canRunCopilot = false;
    mockSession.role = "VIEWER";
    rerender(<CopilotWorkspace {...createProps({ onStartRun })} />);
    expect(screen.queryByRole("button", { name: "Удалить запуск" })).not.toBeInTheDocument();
  });
});
