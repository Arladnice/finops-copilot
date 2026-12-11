import { describe, expect, it } from "vitest";

import {
  agentSseEventSchema,
  authTokensResponseSchema,
  createAgentRunRequestSchema,
  createExportRequestSchema,
  exportJobDtoSchema,
  mapTransactionDtoToModel,
  transactionDtoSchema,
  transactionPagedResponseSchema,
  transactionsQuerySchema,
} from "./index.js";

describe("shared contracts", () => {
  it("maps transaction DTO to domain model via ACL", () => {
    const dto = transactionDtoSchema.parse({
      id: "11111111-1111-4111-8111-111111111111",
      customer_id: "22222222-2222-4222-8222-222222222222",
      customer_name: "Acme Corp",
      segment: "ENTERPRISE",
      amount_cents: 125000,
      currency: "USD",
      status: "PAID",
      failure_code: null,
      occurred_at: "2026-12-01T10:00:00.000Z",
    });

    const model = mapTransactionDtoToModel(dto);
    expect(model.amount).toBe(1250);
    expect(model.customerName).toBe("Acme Corp");
    expect(model.occurredAt).toBeInstanceOf(Date);
  });

  it("validates paginated response and SSE widget artifacts", () => {
    const paged = transactionPagedResponseSchema.parse({
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });
    expect(paged.pageSize).toBe(25);

    const event = agentSseEventSchema.parse({
      type: "artifact.created",
      runId: "run-1",
      widget: {
        kind: "chart",
        title: "Отказы по дням",
        chartType: "line",
        series: [{ label: "2026-12-01", value: 4.2 }],
      },
    });
    expect(event.type).toBe("artifact.created");
  });

  it("validates auth tokens, transactions query defaults, and agent run prompt", () => {
    const query = transactionsQuerySchema.parse({});
    expect(query.page).toBe(1);
    expect(query.pageSize).toBe(25);
    expect(query.sortBy).toBe("occurredAt");
    expect(query.sortDir).toBe("desc");

    const runReq = createAgentRunRequestSchema.parse({ prompt: "  Почему выросли отказы?  " });
    expect(runReq.prompt).toBe("Почему выросли отказы?");

    const auth = authTokensResponseSchema.parse({
      accessToken: "jwt-access",
      refreshToken: "jwt-refresh",
      expiresInSec: 900,
      user: {
        id: "11111111-1111-4111-8111-111111111111",
        email: "owner@finops.dev",
        fullName: "Demo Owner",
        memberships: [
          {
            workspaceId: "22222222-2222-4222-8222-222222222222",
            workspaceName: "Acme SaaS",
            workspaceSlug: "acme-saas",
            role: "OWNER",
            dailyAiQuota: 50,
          },
        ],
      },
    });
    expect(auth.user.memberships[0]?.role).toBe("OWNER");

    const exportReq = createExportRequestSchema.parse({ periodDays: "30", status: "FAILED" });
    expect(exportReq.periodDays).toBe(30);

    const exportJob = exportJobDtoSchema.parse({
      jobId: "job-42",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      status: "completed",
      progress: 100,
      rowCount: 485,
      filename: "finops-transactions-job-42.csv",
      error: null,
      createdAt: "2026-12-11T08:00:00.000Z",
      finishedAt: "2026-12-11T08:00:01.000Z",
    });
    expect(exportJob.rowCount).toBe(485);
  });
});
