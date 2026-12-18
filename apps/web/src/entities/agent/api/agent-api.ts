import {
  type AgentRunDto,
  agentRunDtoSchema,
  type AgentRunPagedResponse,
  agentRunPagedResponseSchema,
  type AgentSseEvent,
  agentSseEventSchema,
  type CreateAgentRunResponse,
  createAgentRunResponseSchema,
} from "@finops/shared";
import { apiFetch } from "@shared/api/http-client";
import { streamSseEvents } from "@shared/api/sse-client";

export async function createAgentRun(
  workspaceId: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<CreateAgentRunResponse> {
  return apiFetch(`/workspaces/${workspaceId}/runs`, {
    method: "POST",
    body: { prompt },
    signal,
    schema: createAgentRunResponseSchema,
  });
}

export async function fetchAgentRuns(
  workspaceId: string,
  page = 1,
  pageSize = 8,
  signal?: AbortSignal,
): Promise<AgentRunPagedResponse> {
  return apiFetch(`/workspaces/${workspaceId}/runs?page=${page}&pageSize=${pageSize}&sortDir=desc`, {
    signal,
    schema: agentRunPagedResponseSchema,
  });
}

export async function fetchAgentRun(workspaceId: string, runId: string, signal?: AbortSignal): Promise<AgentRunDto> {
  return apiFetch(`/workspaces/${workspaceId}/runs/${runId}`, {
    signal,
    schema: agentRunDtoSchema,
  });
}

export async function cancelAgentRun(runId: string): Promise<AgentRunDto> {
  return apiFetch(`/runs/${runId}/cancel`, {
    method: "POST",
    schema: agentRunDtoSchema,
  });
}

export async function deleteAgentRun(workspaceId: string, runId: string): Promise<void> {
  await apiFetch(`/workspaces/${workspaceId}/runs/${runId}`, {
    method: "DELETE",
  });
}

export async function subscribeAgentStream(
  runId: string,
  signal: AbortSignal,
  onEvent: (event: AgentSseEvent) => void,
): Promise<void> {
  await streamSseEvents({
    path: `/runs/${runId}/stream`,
    signal,
    parseEvent: (raw) => {
      const parsed = agentSseEventSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    onEvent,
  });
}
