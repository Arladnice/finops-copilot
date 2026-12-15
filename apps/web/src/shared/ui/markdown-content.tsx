import { Fragment, type ReactNode } from "react";

interface MarkdownContentProps {
  content: string;
  className?: string;
}

type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "hr" }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "paragraph"; lines: string[] };

const INLINE_TOKEN_REGEX = /(\*\*[^*]+\*\*|`[^`]+`)/g;

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_REGEX);
  return parts.map((part, idx) => {
    const key = `${idx}-${part.slice(0, 12)}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-sky-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
}

function isHorizontalRule(trimmed: string): boolean {
  return /^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed);
}

function parseHeading(trimmed: string): { level: 1 | 2 | 3 | 4; text: string } | null {
  const match = /^(#{1,4})\s+(.+)$/.exec(trimmed);
  if (!match || !match[1] || !match[2]) {
    return null;
  }
  const level = Math.min(4, Math.max(1, match[1].length)) as 1 | 2 | 3 | 4;
  return { level, text: match[2].trim() };
}

function parseUnorderedItem(trimmed: string): string | null {
  const match = /^[-*]\s+(.+)$/.exec(trimmed);
  return match?.[1]?.trim() ?? null;
}

function parseOrderedItem(trimmed: string): string | null {
  const match = /^\d+\.\s+(.+)$/.exec(trimmed);
  return match?.[1]?.trim() ?? null;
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
        isHorizontalRule(nextTrimmed) ||
        parseHeading(nextTrimmed) !== null ||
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
