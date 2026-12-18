-- CreateIndex
CREATE INDEX IF NOT EXISTS "Transaction_workspaceId_amountCents_idx" ON "Transaction"("workspaceId", "amountCents" DESC);
