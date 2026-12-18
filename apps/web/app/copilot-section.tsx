"use client";

import { forwardRef, useImperativeHandle, useRef } from "react";

import { useCopilotStream } from "@features/copilot-chat/model/useCopilotStream";
import { CopilotWorkspace } from "@features/copilot-chat/ui/copilot-workspace";

export interface CopilotSectionHandle {
  startInvestigation: (prompt: string) => void;
}

interface CopilotSectionProps {
  workspaceId: string | undefined;
  dailyAiQuota: number;
  userId: string | undefined;
  llmMode?: "demo" | "openai_compatible";
  llmModel?: string;
  onAuditEvent?: () => void;
}

export const CopilotSection = forwardRef<CopilotSectionHandle, CopilotSectionProps>(function CopilotSection(
  { workspaceId, dailyAiQuota, userId, llmMode, llmModel, onAuditEvent },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const copilot = useCopilotStream(workspaceId, dailyAiQuota, userId, onAuditEvent);
  const { startRun } = copilot;

  useImperativeHandle(
    ref,
    () => ({
      startInvestigation: (prompt: string) => {
        containerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        void startRun(prompt);
      },
    }),
    [startRun],
  );

  return (
    <div ref={containerRef} className="xl:col-span-5">
      <CopilotWorkspace
        prompt={copilot.prompt}
        status={copilot.status}
        activeRunId={copilot.activeRunId}
        steps={copilot.steps}
        widgets={copilot.widgets}
        streamedText={copilot.streamedText}
        errorMessage={copilot.errorMessage}
        remainingQuota={copilot.remainingQuota}
        dailyAiQuota={copilot.dailyAiQuota}
        llmMode={llmMode}
        llmModel={llmModel}
        recentRuns={copilot.recentRuns}
        totalRuns={copilot.totalRuns}
        hasMoreRuns={copilot.hasMoreRuns}
        isLoadingHistory={copilot.isLoadingHistory}
        isLoadingMoreRuns={copilot.isLoadingMoreRuns}
        isFallbackUsed={copilot.isFallbackUsed}
        lastRunDurationMs={copilot.lastRunDurationMs}
        lastRunTokens={copilot.lastRunTokens}
        onChangePrompt={copilot.setPrompt}
        onStartRun={copilot.startRun}
        onStopRun={copilot.stopRun}
        onSelectRun={copilot.loadHistoricalRun}
        onLoadMoreRuns={copilot.loadMoreRuns}
        onDeleteRun={copilot.deleteRun}
      />
    </div>
  );
});
