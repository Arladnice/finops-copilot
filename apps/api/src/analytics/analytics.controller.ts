import {
  type AnomaliesQuery,
  anomaliesQuerySchema,
  type AnomaliesResponse,
  type KpiQuery,
  kpiQuerySchema,
  type KpiSummary,
  type TimeseriesResponse,
  type TransactionPagedResponse,
  type TransactionsQuery,
  transactionsQuerySchema,
} from "@finops/shared";
import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";

import { AnalyticsService } from "./analytics.service.js";
import { Roles } from "../auth/decorators.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { RolesGuard } from "../auth/roles.guard.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@Controller("workspaces/:workspaceId")
@UseGuards(JwtAuthGuard, RolesGuard)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get("analytics/kpi")
  @Roles("OWNER", "ANALYST", "VIEWER")
  async getKpi(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query(new ZodValidationPipe(kpiQuerySchema)) query: KpiQuery,
  ): Promise<KpiSummary> {
    return this.analyticsService.getKpiSummary(workspaceId, query);
  }

  @Get("analytics/timeseries")
  @Roles("OWNER", "ANALYST", "VIEWER")
  async getTimeseries(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query(new ZodValidationPipe(kpiQuerySchema)) query: KpiQuery,
  ): Promise<TimeseriesResponse> {
    return this.analyticsService.getTimeseries(workspaceId, query);
  }

  @Get("analytics/anomalies")
  @Roles("OWNER", "ANALYST", "VIEWER")
  async getAnomalies(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query(new ZodValidationPipe(anomaliesQuerySchema)) query: AnomaliesQuery,
  ): Promise<AnomaliesResponse> {
    return this.analyticsService.detectAnomalies(workspaceId, query.lookbackDays);
  }

  @Get("transactions")
  @Roles("OWNER", "ANALYST", "VIEWER")
  async listTransactions(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query(new ZodValidationPipe(transactionsQuerySchema)) query: TransactionsQuery,
  ): Promise<TransactionPagedResponse> {
    return this.analyticsService.listTransactions(workspaceId, query);
  }
}
