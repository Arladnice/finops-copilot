import "dotenv/config";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { CustomerSegment, PrismaClient, TransactionStatus, WorkspaceRole } from "@prisma/client";
import dotenv from "dotenv";

import { hashPassword } from "../src/auth/password.util.js";
import {
  formatRunbookChunkForEmbedding,
  generateConfiguredEmbeddings,
  resolveEmbeddingConfig,
  toPgVectorLiteral,
} from "../src/llm/embedding.util.js";

const rootEnvPath = resolve(process.cwd(), "../../.env");
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const prisma = new PrismaClient();

const DEMO_PASSWORD = process.env.DEMO_SEED_PASSWORD ?? "FinopsDemo123!";
const TARGET_TRANSACTIONS = 52_000;
const BATCH_SIZE = 5_000;

function createPrng(seed: number) {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SeedCustomer {
  id: string;
  segment: CustomerSegment;
  country: string;
  planName: string;
  baseAmountCents: number;
}

const RUNBOOKS: Array<{ title: string; content: string }> = [
  {
    title: "Инцидент 3ds_challenge_timeout в EU Enterprise-сегменте",
    content:
      "Код ошибки 3ds_challenge_timeout возникает при таймауте 3DS2/SCA-верификации через европейский эквайринг (DE, FR, NL, GB) для крупных B2B-транзакций Enterprise. Проверьте латентность ACS-серверов банка-эмитента, переключите трафик на резервный PSP-маршрут и включите MIT-исключение для подтверждённых рекуррентных подписок.",
  },
  {
    title: "Таймауты gateway_504 при пиковом биллинге",
    content:
      "Ошибка gateway_504 означает превышение таймаута ответа платёжного шлюза (>15s) в часы массового списания подписок. Рекомендуется проверить очередь ретраев, использовать idempotency-key и ограничить параллельность батча до 20 req/s.",
  },
  {
    title: "Всплеск возвратов (refund_rate) на тарифе Pro Monthly (SELF_SERVE)",
    content:
      "Аномальный рост REFUNDED-транзакций среди клиентов SELF_SERVE с планом Pro Monthly чаще всего связан с отключёнными уведомлениями за 7 дней до автопродления или ошибкой применения промо-скидки. Проверьте шаблоны уведомлений перед списанием и включите grace period 72 часа.",
  },
  {
    title: "Снижение Net Revenue (revenue_drop) — чеклист расследования",
    content:
      "При резкой просадке чистой выручки сначала сравните gross volume и failed_rate по сегментам ENTERPRISE, SMB, SELF_SERVE за последние 14 дней. Если просадка вызвана ростом отказов в конкретном регионе или failure_code, эскалируйте платёжному провайдеру.",
  },
  {
    title: "Мягкие отказы card_declined и do_not_honor",
    content:
      "Ошибки card_declined и do_not_honor составляют базовый фон отказов (3-5%). Для их снижения используйте Smart Dunning с повторами через 6, 24 и 72 часа в рабочие часы банка-эмитента.",
  },
  {
    title: "Просроченные карты (expired_card) и добровольный отток",
    content:
      "Отказы expired_card снижаются на 35-45% после включения Network Tokenization и автоматического Account Updater на стороне карточных сетей Visa/Mastercard.",
  },
  {
    title: "Ограничение квот AI-агента и политика RBAC",
    content:
      "Запускать AI-расследования (POST /runs) могут только пользователи с ролями OWNER и ANALYST. Роль VIEWER имеет доступ только на чтение дашбордов, транзакций и отчётов. Дневная квота и лимиты запросов контролируются через Redis.",
  },
  {
    title: "Деградация webhook-доставки от платёжного шлюза",
    content:
      "Если статусы транзакций зависают или дублируются, проверьте задержку очереди BullMQ и подпись webhook-событий. Рекомендуется сверка по reconciliation-выгрузке раз в сутки.",
  },
];

async function main() {
  const forceReseed = process.argv.includes("--force");
  const reindexRunbooksOnly = process.argv.includes("--reindex-runbooks");
  const embeddingConfig = resolveEmbeddingConfig(process.env);
  console.info("[seed] Starting FinOps Copilot database seed...");

  const workspace = await prisma.workspace.upsert({
    where: { slug: "acme-saas" },
    update: { name: "Acme SaaS Corp", dailyAiQuota: 50 },
    create: {
      name: "Acme SaaS Corp",
      slug: "acme-saas",
      dailyAiQuota: 50,
    },
  });

  if (reindexRunbooksOnly) {
    const existingChunks = await prisma.runbookChunk.findMany({
      where: { workspaceId: workspace.id },
      select: { id: true, title: true, content: true },
      orderBy: { createdAt: "asc" },
    });
    if (existingChunks.length === 0) {
      console.info(`[seed] Workspace "${workspace.slug}" has no RunbookChunk rows to reindex.`);
      return;
    }

    const texts = existingChunks.map((chunk) => formatRunbookChunkForEmbedding(chunk.title, chunk.content));
    const embeddingResult = await generateConfiguredEmbeddings(texts, {
      config: embeddingConfig,
      onWarn: (message) => console.warn(`[seed] ${message}`),
    });

    for (let i = 0; i < existingChunks.length; i += 1) {
      const chunk = existingChunks[i];
      const vec = embeddingResult.vectors[i];
      if (!chunk || !vec) continue;
      const vecLiteral = toPgVectorLiteral(vec);
      await prisma.$executeRaw`
        UPDATE "RunbookChunk"
        SET embedding = ${vecLiteral}::vector
        WHERE id = ${chunk.id} AND "workspaceId" = ${workspace.id}
      `;
    }

    console.info(
      `[seed] Reindexed ${existingChunks.length} RunbookChunk vector(s) for "${workspace.slug}" using ${embeddingResult.signature}.`,
    );
    return;
  }

  const passwordHash = await hashPassword(DEMO_PASSWORD);

  const demoUsers: Array<{ email: string; fullName: string; role: WorkspaceRole }> = [
    { email: "owner@finops.dev", fullName: "Артём Соколов", role: WorkspaceRole.OWNER },
    { email: "analyst@finops.dev", fullName: "Елена Крылова", role: WorkspaceRole.ANALYST },
    { email: "viewer@finops.dev", fullName: "Дмитрий Волков", role: WorkspaceRole.VIEWER },
  ];

  let ownerUserId = "";
  for (const demoUser of demoUsers) {
    const user = await prisma.user.upsert({
      where: { email: demoUser.email },
      update: { fullName: demoUser.fullName, passwordHash },
      create: {
        email: demoUser.email,
        fullName: demoUser.fullName,
        passwordHash,
      },
    });

    if (demoUser.role === WorkspaceRole.OWNER) {
      ownerUserId = user.id;
    }

    await prisma.membership.upsert({
      where: {
        workspaceId_userId: {
          workspaceId: workspace.id,
          userId: user.id,
        },
      },
      update: { role: demoUser.role },
      create: {
        workspaceId: workspace.id,
        userId: user.id,
        role: demoUser.role,
      },
    });
  }

  const existingTxCount = await prisma.transaction.count({
    where: { workspaceId: workspace.id },
  });

  if (existingTxCount >= 50_000 && !forceReseed) {
    console.info(
      `[seed] Workspace "${workspace.slug}" already has ${existingTxCount} transactions. Skipping bulk seed (pass --force to rebuild).`,
    );
    return;
  }

  if (existingTxCount > 0) {
    console.info("[seed] Cleaning previous workspace dataset for fresh deterministic seed...");
    await prisma.transaction.deleteMany({ where: { workspaceId: workspace.id } });
    await prisma.customer.deleteMany({ where: { workspaceId: workspace.id } });
    await prisma.runbookChunk.deleteMany({ where: { workspaceId: workspace.id } });
  }

  const rand = createPrng(20261208);

  const euCountries = ["DE", "FR", "NL", "GB"];
  const allCountries = ["US", "DE", "FR", "NL", "GB", "CA", "SG", "PL", "ES", "AU"];
  const companyPrefixes = [
    "Nordic",
    "Vertex",
    "Helios",
    "Quantum",
    "Atlas",
    "Cobalt",
    "Pulse",
    "Vector",
    "Strata",
    "Aether",
    "Nexus",
    "Beacon",
  ];
  const companySuffixes = ["Cloud", "Systems", "Labs", "Pay", "Data", "Analytics", "Digital", "Ops", "Soft", "Tech"];

  const customersToCreate: Array<{
    workspaceId: string;
    name: string;
    segment: CustomerSegment;
    country: string;
    planName: string;
  }> = [];

  for (let i = 0; i < 320; i += 1) {
    const prefix = companyPrefixes[i % companyPrefixes.length] ?? "Acme";
    const suffix = companySuffixes[Math.floor(i / companyPrefixes.length) % companySuffixes.length] ?? "Corp";
    const num = String(i + 1).padStart(3, "0");

    let segment: CustomerSegment = CustomerSegment.SELF_SERVE;
    let planName = "Pro Monthly";
    let country = allCountries[Math.floor(rand() * allCountries.length)] ?? "US";

    if (i < 48) {
      segment = CustomerSegment.ENTERPRISE;
      planName = i % 2 === 0 ? "Enterprise Annual" : "Enterprise Scale";
      country = i < 32 ? (euCountries[i % euCountries.length] ?? "DE") : "US";
    } else if (i < 160) {
      segment = CustomerSegment.SMB;
      planName = i % 2 === 0 ? "Business Pro" : "Growth Monthly";
    } else {
      segment = CustomerSegment.SELF_SERVE;
      planName = i % 3 === 0 ? "Starter" : "Pro Monthly";
    }

    customersToCreate.push({
      workspaceId: workspace.id,
      name: `${prefix} ${suffix} #${num}`,
      segment,
      country,
      planName,
    });
  }

  await prisma.customer.createMany({ data: customersToCreate });
  const createdCustomers = await prisma.customer.findMany({
    where: { workspaceId: workspace.id },
    select: { id: true, segment: true, country: true, planName: true },
  });

  const seededCustomers: SeedCustomer[] = createdCustomers.map((c) => {
    let baseAmountCents = 7900;
    if (c.segment === CustomerSegment.ENTERPRISE) {
      baseAmountCents = c.planName === "Enterprise Annual" ? 420_000 : 240_000;
    } else if (c.segment === CustomerSegment.SMB) {
      baseAmountCents = c.planName === "Business Pro" ? 68_000 : 39_000;
    } else {
      baseAmountCents = c.planName === "Pro Monthly" ? 9_900 : 3_900;
    }
    return { ...c, baseAmountCents };
  });

  const nowMs = Date.now();
  const dayMs = 86_400_000;
  const baselineFailureCodes = ["card_declined", "insufficient_funds", "expired_card", "do_not_honor"];

  console.info(`[seed] Generating ${TARGET_TRANSACTIONS} transactions across 90 days...`);

  let inserted = 0;
  const batch: Array<{
    workspaceId: string;
    customerId: string;
    amountCents: number;
    currency: string;
    status: TransactionStatus;
    failureCode: string | null;
    occurredAt: Date;
  }> = [];

  for (let i = 0; i < TARGET_TRANSACTIONS; i += 1) {
    const customer = seededCustomers[Math.floor(rand() * seededCustomers.length)];
    if (!customer) continue;

    // Slight bias toward more recent days (still spread across 0..89 days)
    const daysAgo = Math.floor(Math.pow(rand(), 1.08) * 90);
    const intraDayOffset = Math.floor(rand() * dayMs);
    const occurredAt = new Date(nowMs - daysAgo * dayMs - intraDayOffset);

    const variance = 0.8 + rand() * 0.45;
    const amountCents = Math.max(900, Math.round((customer.baseAmountCents * variance) / 100) * 100);

    let failedThreshold = 0.048;
    let refundedThreshold = 0.024;
    let isEuEnterpriseSpike = false;

    // Planted Anomaly 1: last 3 days spike in EU ENTERPRISE 3DS / gateway timeouts
    if (daysAgo <= 2 && customer.segment === CustomerSegment.ENTERPRISE && euCountries.includes(customer.country)) {
      failedThreshold = 0.42;
      isEuEnterpriseSpike = true;
    }

    // Planted Anomaly 2: days 5..7 ago refund wave in SELF_SERVE Pro Monthly
    if (
      daysAgo >= 5 &&
      daysAgo <= 7 &&
      customer.segment === CustomerSegment.SELF_SERVE &&
      customer.planName === "Pro Monthly"
    ) {
      refundedThreshold = 0.19;
    }

    const roll = rand();
    let status: TransactionStatus = TransactionStatus.PAID;
    let failureCode: string | null = null;

    if (roll < failedThreshold) {
      status = TransactionStatus.FAILED;
      if (isEuEnterpriseSpike) {
        const errRoll = rand();
        failureCode = errRoll < 0.65 ? "3ds_challenge_timeout" : errRoll < 0.9 ? "gateway_504" : "card_declined";
      } else {
        failureCode = baselineFailureCodes[Math.floor(rand() * baselineFailureCodes.length)] ?? "card_declined";
      }
    } else if (roll < failedThreshold + refundedThreshold) {
      status = TransactionStatus.REFUNDED;
    }

    batch.push({
      workspaceId: workspace.id,
      customerId: customer.id,
      amountCents,
      currency: "USD",
      status,
      failureCode,
      occurredAt,
    });

    if (batch.length >= BATCH_SIZE || i === TARGET_TRANSACTIONS - 1) {
      await prisma.transaction.createMany({ data: batch });
      inserted += batch.length;
      batch.length = 0;
      console.info(`[seed] Inserted ${inserted}/${TARGET_TRANSACTIONS} transactions...`);
    }
  }

  const runbookTexts = RUNBOOKS.map((rb) => formatRunbookChunkForEmbedding(rb.title, rb.content));
  const runbookEmbeddings = await generateConfiguredEmbeddings(runbookTexts, {
    config: embeddingConfig,
    onWarn: (message) => console.warn(`[seed] ${message}`),
  });
  console.info(
    `[seed] Seeding ${RUNBOOKS.length} RunbookChunk vectors into pgvector (${runbookEmbeddings.signature})...`,
  );
  for (let i = 0; i < RUNBOOKS.length; i += 1) {
    const rb = RUNBOOKS[i];
    const vec = runbookEmbeddings.vectors[i];
    if (!rb || !vec) continue;
    const vecLiteral = toPgVectorLiteral(vec);
    await prisma.$executeRaw`
      INSERT INTO "RunbookChunk" ("id", "workspaceId", "title", "content", "embedding", "createdAt")
      VALUES (gen_random_uuid()::text, ${workspace.id}, ${rb.title}, ${rb.content}, ${vecLiteral}::vector, NOW())
    `;
  }

  await prisma.auditLog.create({
    data: {
      workspaceId: workspace.id,
      userId: ownerUserId || null,
      action: "workspace.seeded",
      metaJson: {
        transactionsSeeded: inserted,
        customersSeeded: seededCustomers.length,
        runbooksSeeded: RUNBOOKS.length,
        embeddingSignature: runbookEmbeddings.signature,
      },
    },
  });

  console.info("[seed] Seed completed successfully.");
}

main()
  .catch((error) => {
    console.error("[seed] Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
