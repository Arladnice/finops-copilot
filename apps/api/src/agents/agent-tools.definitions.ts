import { type LlmToolDefinition } from "../llm/llm.types.js";

export const AGENT_SYSTEM_PROMPT = `Ты — FinOps Copilot, старший аналитик финансовых операций B2B SaaS-платформы.
У тебя есть доступ к инструментам для работы с базой из 50 000+ транзакций и базой регламентов (runbooks):
1. query_revenue_metrics — агрегации выручки, возвратов и ошибок оплаты по дням, сегментам или статусам.
2. detect_anomalies — поиск статистических аномалий (failed_rate, refund_rate, revenue_drop) за последние дни.
3. search_runbooks — поиск причин инцидентов и инструкций в базе регламентов (pgvector RAG).
4. emit_widget — вывод интерактивного графика или таблицы в интерфейс пользователя.

Правила работы:
- Никогда не выдумывай цифры и коды ошибок: всегда сначала вызывай инструменты.
- Для расследования аномалий: проверь метрики -> найди аномалии -> найди регламент в runbooks -> при необходимости построй виджет emit_widget.
- Для emit_widget: при kind="chart" обязательно передавай все точки в series: [{ label, value }] (числовой value) и не передавай rows/columns; при kind="table" передавай columns и rows.
- В финальном ответе кратко и структурированно на русском языке укажи факты, суммы, сегменты, коды ошибок и конкретные шаги по устранению. Не используй LaTeX-формулы (вместо $z$ пиши просто z-score).`;

export const AGENT_OPENAI_TOOLS: LlmToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_revenue_metrics",
      description:
        "Получить агрегированные метрики выручки, отказов и возвратов из PostgreSQL (по умолчанию periodDays=30, groupBy=day).",
      parameters: {
        type: "object",
        properties: {
          periodDays: { type: "integer", minimum: 1, maximum: 365 },
          segment: { type: "string", enum: ["ENTERPRISE", "SMB", "SELF_SERVE"] },
          groupBy: { type: "string", enum: ["day", "segment", "status"] },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "detect_anomalies",
      description:
        "Найти аномалии в доле отказов, возвратах или падении выручки по z-score (по умолчанию lookbackDays=14, metric=failed_rate).",
      parameters: {
        type: "object",
        properties: {
          lookbackDays: { type: "integer", minimum: 7, maximum: 90 },
          metric: { type: "string", enum: ["failed_rate", "refund_rate", "revenue_drop"] },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_runbooks",
      description: "Найти релевантные постмортемы и регламенты в базе знаний (pgvector + FTS, по умолчанию limit=4).",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 2, maxLength: 200 },
          limit: { type: "integer", minimum: 1, maximum: 10 },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "emit_widget",
      description:
        "Передать структурированный виджет графика или таблицы для рендера в UI. Для kind='chart' обязательно передавай все точки в series ([{ label, value }]), а для kind='table' — columns и rows.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["chart", "table"] },
          title: { type: "string" },
          chartType: { type: "string", enum: ["line", "bar"], description: "Тип графика (только для kind='chart')" },
          series: {
            type: "array",
            description: "Обязательно для kind='chart': все точки графика [{ label, value }]",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                value: { type: "number" },
              },
              required: ["label", "value"],
            },
          },
          columns: {
            type: "array",
            description: "Только для kind='table': заголовки колонок",
            items: { type: "string" },
          },
          rows: {
            type: "array",
            description: "Только для kind='table': строки таблицы",
            items: {
              type: "array",
              items: { type: "string" },
            },
          },
        },
        required: ["kind", "title"],
      },
    },
  },
];
