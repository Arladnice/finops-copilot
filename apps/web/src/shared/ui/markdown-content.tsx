import { Fragment, type ReactNode } from "react";

interface MarkdownContentProps {
  content: string;
  className?: string;
}

type TableAlignment = "left" | "center" | "right";

type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "hr" }
  | { type: "code"; language: string; code: string }
  | { type: "table"; headers: string[]; alignments: TableAlignment[]; rows: string[][] }
  | { type: "blockquote"; lines: string[] }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "paragraph"; lines: string[] };

const TABLE_ALIGN_CLASS: Record<TableAlignment, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function hasControlOrWhitespaceChar(value: string): boolean {
  if (/\s/.test(value)) {
    return true;
  }
  for (let idx = 0; idx < value.length; idx += 1) {
    const code = value.charCodeAt(idx);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function getSafeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || hasControlOrWhitespaceChar(trimmed)) {
    return null;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.length > 0) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function renderInlineMarkdown(text: string, isLinkAllowed = true): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /`([^`]+)`|\[([^[\]]+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)|\*\*((?:[^*]|\*(?!\*))+)\*\*|\*([^\s*](?:[^*]*[^\s*])?)\*/g;

  let lastIndex = 0;
  let tokenIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(<Fragment key={`txt-${tokenIndex}`}>{text.slice(lastIndex, match.index)}</Fragment>);
      tokenIndex += 1;
    }

    const codeContent = match[1];
    const linkLabel = match[2];
    const linkRawUrl = match[3];
    const boldContent = match[4];
    const italicContent = match[5];
    const key = `tok-${tokenIndex}`;

    if (codeContent !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-sky-300"
        >
          {codeContent}
        </code>,
      );
    } else if (linkLabel !== undefined && linkRawUrl !== undefined) {
      const safeUrl = isLinkAllowed ? getSafeHttpUrl(linkRawUrl) : null;
      if (safeUrl !== null) {
        nodes.push(
          <a
            key={key}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-400 underline decoration-sky-400/50 underline-offset-2 transition-colors hover:text-sky-300"
          >
            {renderInlineMarkdown(linkLabel, false)}
          </a>,
        );
      } else {
        nodes.push(<Fragment key={key}>{linkLabel}</Fragment>);
      }
    } else if (boldContent !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-slate-100">
          {renderInlineMarkdown(boldContent, isLinkAllowed)}
        </strong>,
      );
    } else if (italicContent !== undefined) {
      nodes.push(
        <em key={key} className="italic text-slate-100">
          {renderInlineMarkdown(italicContent, isLinkAllowed)}
        </em>,
      );
    }

    tokenIndex += 1;
    lastIndex = tokenRegex.lastIndex;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={`txt-${tokenIndex}`}>{text.slice(lastIndex)}</Fragment>);
  }

  return nodes;
}

function isHorizontalRule(trimmed: string): boolean {
  return /^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed);
}

function parseCodeFenceOpen(trimmed: string): { fenceLength: number; language: string } | null {
  const match = /^(`{3,})([^`]*)$/.exec(trimmed);
  if (!match || !match[1]) {
    return null;
  }
  const info = (match[2] ?? "").trim();
  const language = info.split(/\s+/)[0] ?? "";
  return { fenceLength: match[1].length, language };
}

function isCodeFenceClose(trimmed: string, fenceLength: number): boolean {
  const match = /^(`{3,})\s*$/.exec(trimmed);
  return match !== null && (match[1]?.length ?? 0) >= fenceLength;
}

function parseHeading(trimmed: string): { level: 1 | 2 | 3 | 4; text: string } | null {
  const match = /^(#{1,6})\s+(.+)$/.exec(trimmed);
  if (!match || !match[1] || !match[2]) {
    return null;
  }
  const level = Math.min(4, Math.max(1, match[1].length)) as 1 | 2 | 3 | 4;
  return { level, text: match[2].trim() };
}

function parseBlockquoteLine(trimmed: string): string | null {
  const match = /^>\s?(.*)$/.exec(trimmed);
  return match ? (match[1] ?? "") : null;
}

function splitTableRow(line: string): string[] {
  let content = line.trim();
  if (content.startsWith("|")) {
    content = content.slice(1);
  }
  if (content.endsWith("|") && !content.endsWith("\\|")) {
    content = content.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  for (let idx = 0; idx < content.length; idx += 1) {
    const ch = content[idx];
    if (ch === "\\" && content[idx + 1] === "|") {
      current += "|";
      idx += 1;
    } else if (ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch ?? "";
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(trimmed: string): TableAlignment[] | null {
  if (!trimmed.includes("|")) {
    return null;
  }
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) {
    return null;
  }

  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) {
      return null;
    }
    const isLeftColon = cell.startsWith(":");
    const isRightColon = cell.endsWith(":");
    if (isLeftColon && isRightColon) {
      alignments.push("center");
    } else if (isRightColon) {
      alignments.push("right");
    } else {
      alignments.push("left");
    }
  }
  return alignments;
}

function parseTable(
  lines: string[],
  startIndex: number,
): { block: Extract<MarkdownBlock, { type: "table" }>; nextIndex: number } | null {
  if (startIndex + 1 >= lines.length) {
    return null;
  }
  const headerTrimmed = (lines[startIndex] ?? "").trim();
  const separatorTrimmed = (lines[startIndex + 1] ?? "").trim();

  if (!headerTrimmed.includes("|")) {
    return null;
  }

  const alignments = parseTableSeparator(separatorTrimmed);
  if (!alignments) {
    return null;
  }

  const headers = splitTableRow(headerTrimmed);
  if (headers.length === 0 || headers.length !== alignments.length) {
    return null;
  }

  const rows: string[][] = [];
  let rowIndex = startIndex + 2;
  while (rowIndex < lines.length) {
    const rowTrimmed = (lines[rowIndex] ?? "").trim();
    if (
      !rowTrimmed ||
      !rowTrimmed.includes("|") ||
      parseCodeFenceOpen(rowTrimmed) !== null ||
      parseHeading(rowTrimmed) !== null ||
      parseBlockquoteLine(rowTrimmed) !== null ||
      isHorizontalRule(rowTrimmed)
    ) {
      break;
    }
    const rawCells = splitTableRow(rowTrimmed);
    const normalizedCells = Array.from({ length: headers.length }, (_, cellIdx) => rawCells[cellIdx] ?? "");
    rows.push(normalizedCells);
    rowIndex += 1;
  }

  return {
    block: { type: "table", headers, alignments, rows },
    nextIndex: rowIndex,
  };
}

function parseUnorderedItem(trimmed: string): string | null {
  const match = /^[-*]\s+(.+)$/.exec(trimmed);
  return match?.[1]?.trim() ?? null;
}

function parseOrderedItem(trimmed: string): string | null {
  const match = /^\d+\.\s+(.+)$/.exec(trimmed);
  return match?.[1]?.trim() ?? null;
}

function splitLinesIntoParagraphs(lines: string[]): string[][] {
  const paragraphs: string[][] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (!line.trim()) {
      if (current.length > 0) {
        paragraphs.push(current);
        current = [];
      }
    } else {
      current.push(line.trim());
    }
  }
  if (current.length > 0) {
    paragraphs.push(current);
  }
  return paragraphs;
}

function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];

  let index = 0;
  while (index < lines.length) {
    const rawLine = lines[index] ?? "";
    const trimmed = rawLine.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const fenceOpen = parseCodeFenceOpen(trimmed);
    if (fenceOpen !== null) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length) {
        const nextRaw = lines[index] ?? "";
        if (isCodeFenceClose(nextRaw.trim(), fenceOpen.fenceLength)) {
          index += 1;
          break;
        }
        codeLines.push(nextRaw);
        index += 1;
      }
      blocks.push({ type: "code", language: fenceOpen.language, code: codeLines.join("\n") });
      continue;
    }

    if (isHorizontalRule(trimmed)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    const heading = parseHeading(trimmed);
    if (heading) {
      blocks.push({ type: "heading", level: heading.level, text: heading.text });
      index += 1;
      continue;
    }

    const quoteFirst = parseBlockquoteLine(trimmed);
    if (quoteFirst !== null) {
      const quoteLines: string[] = [quoteFirst];
      index += 1;
      while (index < lines.length) {
        const nextQuote = parseBlockquoteLine((lines[index] ?? "").trim());
        if (nextQuote === null) {
          break;
        }
        quoteLines.push(nextQuote);
        index += 1;
      }
      if (quoteLines.some((line) => line.trim().length > 0)) {
        blocks.push({ type: "blockquote", lines: quoteLines });
      }
      continue;
    }

    const table = parseTable(lines, index);
    if (table !== null) {
      blocks.push(table.block);
      index = table.nextIndex;
      continue;
    }

    const unorderedFirst = parseUnorderedItem(trimmed);
    if (unorderedFirst !== null) {
      const items: string[] = [unorderedFirst];
      index += 1;
      while (index < lines.length) {
        const nextItem = parseUnorderedItem((lines[index] ?? "").trim());
        if (nextItem === null) {
          break;
        }
        items.push(nextItem);
        index += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    const orderedFirst = parseOrderedItem(trimmed);
    if (orderedFirst !== null) {
      const items: string[] = [orderedFirst];
      index += 1;
      while (index < lines.length) {
        const nextItem = parseOrderedItem((lines[index] ?? "").trim());
        if (nextItem === null) {
          break;
        }
        items.push(nextItem);
        index += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    const paragraphLines: string[] = [trimmed];
    index += 1;
    while (index < lines.length) {
      const nextTrimmed = (lines[index] ?? "").trim();
      if (
        !nextTrimmed ||
        parseCodeFenceOpen(nextTrimmed) !== null ||
        isHorizontalRule(nextTrimmed) ||
        parseHeading(nextTrimmed) !== null ||
        parseBlockquoteLine(nextTrimmed) !== null ||
        parseTable(lines, index) !== null ||
        parseUnorderedItem(nextTrimmed) !== null ||
        parseOrderedItem(nextTrimmed) !== null
      ) {
        break;
      }
      paragraphLines.push(nextTrimmed);
      index += 1;
    }
    blocks.push({ type: "paragraph", lines: paragraphLines });
  }

  return blocks;
}

export function MarkdownContent({ content, className }: MarkdownContentProps) {
  const blocks = parseMarkdownBlocks(content);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className={`space-y-2.5 text-xs leading-relaxed text-slate-200 ${className ?? ""}`}>
      {blocks.map((block, blockIdx) => {
        const key = `${block.type}-${blockIdx}`;

        if (block.type === "hr") {
          return <hr key={key} className="my-2 border-slate-800" />;
        }

        if (block.type === "code") {
          return (
            <div key={key} className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/90">
              {block.language ? (
                <div className="border-b border-slate-800/90 bg-slate-900/70 px-3 py-1 font-mono text-[10px] tracking-wider text-slate-400 uppercase">
                  {block.language}
                </div>
              ) : null}
              <pre className="overflow-x-auto p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                <code>{block.code}</code>
              </pre>
            </div>
          );
        }

        if (block.type === "table") {
          return (
            <div key={key} className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/60">
              <table className="w-full border-collapse text-xs">
                <thead className="border-b border-slate-800 bg-slate-900/80 text-slate-300">
                  <tr>
                    {block.headers.map((header, cellIdx) => (
                      <th
                        key={`${key}-th-${cellIdx}`}
                        className={`px-3 py-2 font-semibold whitespace-nowrap ${TABLE_ALIGN_CLASS[block.alignments[cellIdx] ?? "left"]}`}
                      >
                        {renderInlineMarkdown(header)}
                      </th>
                    ))}
                  </tr>
                </thead>
                {block.rows.length > 0 ? (
                  <tbody className="divide-y divide-slate-800/70">
                    {block.rows.map((row, rowIdx) => (
                      <tr key={`${key}-tr-${rowIdx}`} className="transition-colors hover:bg-slate-900/40">
                        {row.map((cell, cellIdx) => (
                          <td
                            key={`${key}-td-${rowIdx}-${cellIdx}`}
                            className={`px-3 py-2 text-slate-200 ${TABLE_ALIGN_CLASS[block.alignments[cellIdx] ?? "left"]}`}
                          >
                            {renderInlineMarkdown(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                ) : null}
              </table>
            </div>
          );
        }

        if (block.type === "blockquote") {
          const paragraphs = splitLinesIntoParagraphs(block.lines);
          if (paragraphs.length === 0) {
            return null;
          }
          return (
            <blockquote
              key={key}
              className="space-y-1.5 rounded-r border-l-2 border-sky-500/70 bg-slate-900/40 py-1.5 pr-3 pl-3 text-slate-300"
            >
              {paragraphs.map((paraLines, paraIdx) => (
                <p key={`${key}-bqp-${paraIdx}`}>
                  {paraLines.map((line, lineIdx) => (
                    <Fragment key={`${key}-bql-${paraIdx}-${lineIdx}`}>
                      {lineIdx > 0 ? <br /> : null}
                      {renderInlineMarkdown(line)}
                    </Fragment>
                  ))}
                </p>
              ))}
            </blockquote>
          );
        }

        if (block.type === "heading") {
          if (block.level <= 2) {
            return (
              <h3 key={key} className="pt-1 text-sm font-semibold text-slate-50">
                {renderInlineMarkdown(block.text)}
              </h3>
            );
          }
          if (block.level === 3) {
            return (
              <h3 key={key} className="pt-1 text-[13px] font-semibold text-slate-100">
                {renderInlineMarkdown(block.text)}
              </h3>
            );
          }
          return (
            <h4 key={key} className="pt-0.5 text-xs font-semibold tracking-wide text-sky-300">
              {renderInlineMarkdown(block.text)}
            </h4>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={key} className="list-disc space-y-1 pl-4 marker:text-sky-400">
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-li-${itemIdx}`}>{renderInlineMarkdown(item)}</li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol key={key} className="list-decimal space-y-1 pl-4 marker:font-mono marker:text-sky-400">
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-li-${itemIdx}`}>{renderInlineMarkdown(item)}</li>
              ))}
            </ol>
          );
        }

        return (
          <p key={key} className="text-slate-200">
            {block.lines.map((line, lineIdx) => (
              <Fragment key={`${key}-ln-${lineIdx}`}>
                {lineIdx > 0 ? <br /> : null}
                {renderInlineMarkdown(line)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
