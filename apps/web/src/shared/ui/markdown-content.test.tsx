import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MarkdownContent } from "./markdown-content";

describe("MarkdownContent", () => {
  it("renders headings, bold, inline code, lists, horizontal rules and paragraphs", () => {
    const markdown = [
      "### Итоги расследования",
      "#### Детали инцидента",
      "Обнаружен всплеск **3ds_challenge_timeout** с кодом `ERR_3DS`.",
      "",
      "- Проверить шлюз `gateway-eu`",
      "* Уведомить дежурного",
      "",
      "1. Включить резервный маршрут",
      "2. Сверить конверсию",
      "",
      "---",
      "Итоговый вывод по сегменту Enterprise.",
    ].join("\n");

    const { container } = render(<MarkdownContent content={markdown} />);

    expect(screen.getByRole("heading", { level: 3, name: "Итоги расследования" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 4, name: "Детали инцидента" })).toBeInTheDocument();
    expect(screen.getByText("3ds_challenge_timeout").tagName).toBe("STRONG");
    expect(screen.getByText("ERR_3DS").tagName).toBe("CODE");
    expect(screen.getByText("Уведомить дежурного").closest("ul")).not.toBeNull();
    expect(screen.getByText("Включить резервный маршрут").closest("ol")).not.toBeNull();
    expect(container.querySelector("hr")).not.toBeNull();
    expect(screen.getByText("Итоговый вывод по сегменту Enterprise.")).toBeInTheDocument();
  });

  it("renders fenced code blocks with optional language label, indentation, and horizontal scroll", () => {
    const markdown = [
      "Запрос диагностики:",
      "```sql",
      "SELECT gateway, COUNT(*)",
      "  FROM payments",
      "  WHERE status = 'FAILED';",
      "```",
      "",
      "```",
      "plain **raw** <script>alert(1)</script>",
      "```",
    ].join("\n");

    const { container } = render(<MarkdownContent content={markdown} />);

    const preElements = container.querySelectorAll("pre");
    expect(preElements).toHaveLength(2);
    expect(preElements[0]?.className).toContain("overflow-x-auto");
    expect(screen.getByText("sql")).toBeInTheDocument();
    expect(preElements[0]?.querySelector("code")?.textContent).toBe(
      "SELECT gateway, COUNT(*)\n  FROM payments\n  WHERE status = 'FAILED';",
    );

    expect(preElements[1]?.querySelector("code")?.textContent).toBe("plain **raw** <script>alert(1)</script>");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("strong")).toBeNull();
  });

  it("handles unclosed fenced code blocks gracefully during live SSE streaming", () => {
    const streamingMarkdown = [
      "### Постмортем (в процессе)",
      "```json",
      "{",
      '  "errorCode": "3ds_challenge_timeout"',
    ].join("\n");

    const { container } = render(<MarkdownContent content={streamingMarkdown} />);

    expect(screen.getByRole("heading", { level: 3, name: "Постмортем (в процессе)" })).toBeInTheDocument();
    expect(screen.getByText("json")).toBeInTheDocument();
    const codeElement = container.querySelector("pre > code");
    expect(codeElement).not.toBeNull();
    expect(codeElement?.textContent).toBe('{\n  "errorCode": "3ds_challenge_timeout"');
  });

  it("renders GFM tables with alignments, inline formatting, escaped pipes, and scroll container", () => {
    const markdown = [
      "| Gateway | Share | Status |",
      "| :--- | :---: | ---: |",
      "| `gateway-eu` | **42%** | [Runbook](https://docs.example.com/eu) |",
      "| a \\| b | *18%* | OK |",
    ].join("\n");

    render(<MarkdownContent content={markdown} />);

    const table = screen.getByRole("table");
    expect(table.parentElement?.className).toContain("overflow-x-auto");

    const headers = within(table).getAllByRole("columnheader");
    expect(headers.map((th) => th.textContent)).toEqual(["Gateway", "Share", "Status"]);
    expect(headers[0]?.className).toContain("text-left");
    expect(headers[1]?.className).toContain("text-center");
    expect(headers[2]?.className).toContain("text-right");

    const cells = within(table).getAllByRole("cell");
    expect(cells).toHaveLength(6);
    expect(within(cells[0]!).getByText("gateway-eu").tagName).toBe("CODE");
    expect(within(cells[1]!).getByText("42%").tagName).toBe("STRONG");
    const link = within(cells[2]!).getByRole("link", { name: "Runbook" });
    expect(link).toHaveAttribute("href", "https://docs.example.com/eu");
    expect(cells[3]?.textContent).toBe("a | b");
    expect(within(cells[4]!).getByText("18%").tagName).toBe("EM");
  });

  it("renders blockquotes with inline formatting and multiple paragraphs", () => {
    const markdown = [
      "> **Корневая причина:** деградация *3DS ACS* провайдера.",
      "> Рекомендуется включить `fallback-route`.",
      ">",
      "> Второй абзац цитаты.",
    ].join("\n");

    const { container } = render(<MarkdownContent content={markdown} />);

    const blockquote = container.querySelector("blockquote");
    expect(blockquote).not.toBeNull();
    expect(blockquote?.className).toContain("border-l-2");
    expect(within(blockquote!).getByText("Корневая причина:").tagName).toBe("STRONG");
    expect(within(blockquote!).getByText("3DS ACS").tagName).toBe("EM");
    expect(within(blockquote!).getByText("fallback-route").tagName).toBe("CODE");
    expect(within(blockquote!).getByText("Второй абзац цитаты.")).toBeInTheDocument();
  });

  it("renders inline italic without breaking bold, bullet markers, math expressions, or inline code", () => {
    const markdown = [
      "Оценка: **критический** и *нестабильный* шлюз, формула 2 * 3 * 4, код `*literal*`.",
      "",
      "* Проверить *latency* на `gateway-us`",
      "Комбинация **жирный и *курсив* вместе**.",
    ].join("\n");

    const { container } = render(<MarkdownContent content={markdown} />);

    expect(screen.getByText("критический").tagName).toBe("STRONG");
    expect(screen.getByText("нестабильный").tagName).toBe("EM");
    expect(screen.getByText("latency").tagName).toBe("EM");
    expect(screen.getByText("latency").closest("li")).not.toBeNull();
    expect(screen.getByText("*literal*").tagName).toBe("CODE");
    expect(screen.getByText(/формула 2 \* 3 \* 4/)).toBeInTheDocument();

    const emNodes = Array.from(container.querySelectorAll("em")).map((node) => node.textContent);
    expect(emNodes).toEqual(["нестабильный", "latency", "курсив"]);
  });

  it("renders safe http and https links with target=_blank and rel=noopener noreferrer", () => {
    const markdown = [
      "См. [Status Page](https://status.example.com/incidents/42) и",
      "[Legacy Docs](http://docs.internal.example.com/guide_(v2)) и",
      "[**Важный отчёт**](https://reports.example.com/q4).",
    ].join(" ");

    render(<MarkdownContent content={markdown} />);

    const statusLink = screen.getByRole("link", { name: "Status Page" });
    expect(statusLink).toHaveAttribute("href", "https://status.example.com/incidents/42");
    expect(statusLink).toHaveAttribute("target", "_blank");
    expect(statusLink).toHaveAttribute("rel", "noopener noreferrer");

    const legacyLink = screen.getByRole("link", { name: "Legacy Docs" });
    expect(legacyLink).toHaveAttribute("href", "http://docs.internal.example.com/guide_(v2)");
    expect(legacyLink).toHaveAttribute("target", "_blank");
    expect(legacyLink).toHaveAttribute("rel", "noopener noreferrer");

    const boldLink = screen.getByRole("link", { name: "Важный отчёт" });
    expect(boldLink).toHaveAttribute("href", "https://reports.example.com/q4");
    expect(within(boldLink).getByText("Важный отчёт").tagName).toBe("STRONG");
  });

  it("rejects unsafe link schemes (javascript:, data:, vbscript:, relative) and renders them as plain text", () => {
    const markdown = [
      "Атака 1: [Нажми сюда](javascript:alert(1))",
      "Атака 2: [Uppercase JS](JAVASCRIPT:alert(2))",
      "Атака 3: [Data URI](data:text/html,<script>alert(1)</script>)",
      "Атака 4: [VBScript](vbscript:msgbox(1))",
      "Атака 5: [Protocol Relative](//evil.example.com/phish)",
      "Атака 6: [Relative Path](/admin/delete)",
      "Атака 7: [File Scheme](file:///etc/passwd)",
    ].join("\n");

    const { container } = render(<MarkdownContent content={markdown} />);

    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/Нажми сюда/)).toBeInTheDocument();
    expect(screen.getByText(/Uppercase JS/)).toBeInTheDocument();
    expect(screen.getByText(/Data URI/)).toBeInTheDocument();
    expect(screen.getByText(/VBScript/)).toBeInTheDocument();
    expect(screen.getByText(/Protocol Relative/)).toBeInTheDocument();
    expect(screen.getByText(/Relative Path/)).toBeInTheDocument();
    expect(screen.getByText(/File Scheme/)).toBeInTheDocument();
  });

  it("safely renders raw HTML as plain text without injecting elements", () => {
    const { container } = render(
      <MarkdownContent
        content={"Проверка безопасности: <script>window.__xss = 1</script> и <img src=x onerror=alert(1)>"}
      />,
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/<script>window\.__xss = 1<\/script>/)).toBeInTheDocument();
  });

  it("returns null for empty or whitespace-only content", () => {
    const { container } = render(<MarkdownContent content={"   \n\n  "} />);
    expect(container.firstChild).toBeNull();
  });
});
