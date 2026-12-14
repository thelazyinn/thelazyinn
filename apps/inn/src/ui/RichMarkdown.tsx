import { memo, useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remend from "remend";
import { platform } from "../lib/engine";
import { remarkDialogue } from "../screens/story/dialogue";
import { cx } from "./controls";

const PROSE_PLUGINS = [remarkGfm, remarkBreaks, remarkDialogue];
const NOTES_PLUGINS = [remarkGfm, remarkBreaks];
const NO_PICTURES = ["img"];

/** Only plain web addresses. Anything else is shown as text. */
const urlTransform = (url: string) => (/^https?:\/\//i.test(url) ? url : "");

function openExternal(address: string) {
  if (platform.desktop) void platform.desktop.openExternal(address);
  else window.open(address, "_blank", "noopener,noreferrer");
}

function SafeLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  if (!href) return <>{children}</>;
  const shown = href.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  const isSame =
    typeof children === "string" &&
    children.replace(/^https?:\/\//i, "").replace(/\/$/, "") === shown;
  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault();
          openExternal(href);
        }}
        className="text-primary underline decoration-primary/45 underline-offset-2 transition-colors hover:decoration-primary"
      >
        {children}
      </a>
      {!isSame && <span className="break-all text-[0.85em] text-muted"> ({shown})</span>}
    </>
  );
}

const SHARED_COMPONENTS: Components = {
  a: SafeLink,
  p: ({ children }) => <p className="mb-[0.75em] last:mb-0">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-text">{children}</strong>,
  del: ({ children }) => <del className="opacity-70">{children}</del>,
  ul: ({ children }) => (
    <ul className="mb-[0.75em] list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-[0.75em] list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>
  ),
  li: ({ children }) => <li>{children}</li>,
  hr: () => <hr className="my-4 border-line-soft" />,
  blockquote: ({ children }) => (
    <blockquote className="mb-[0.75em] rounded-r-lg border-l-2 border-dialogue/50 bg-surface/60 px-3.5 py-1.5 text-muted last:mb-0">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="rounded-md bg-accent/80 px-1.5 py-0.5 font-mono text-[0.86em] text-text">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="mb-[0.75em] overflow-x-auto rounded-xl border border-hairline bg-surface p-3 font-mono text-[0.84em] leading-relaxed last:mb-0">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mb-[0.75em] overflow-x-auto rounded-xl border border-hairline last:mb-0">
      <table className="w-full border-collapse text-left text-[0.9em] tabular-nums">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-surface/80 text-muted">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b border-hairline px-3 py-1.5 font-semibold">{children}</th>
  ),
  td: ({ children }) => <td className="border-b border-hairline/60 px-3 py-1.5">{children}</td>,
};

const PROSE_COMPONENTS: Components = {
  ...SHARED_COMPONENTS,
  p: ({ children }) => <p className="mb-[var(--inn-paragraph-gap,0.75em)] last:mb-0">{children}</p>,
  em: ({ children }) => <em className="text-narration">{children}</em>,
  q: ({ children }) => (
    <q className="text-dialogue before:content-none after:content-none">{children}</q>
  ),
  h1: ({ children }) => (
    <p className="mt-2 mb-[0.5em] text-[1.15em] leading-snug font-semibold tracking-tight first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h2: ({ children }) => (
    <p className="mt-2 mb-[0.45em] text-[1.08em] leading-snug font-semibold tracking-tight first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h3: ({ children }) => (
    <p className="mt-1.5 mb-[0.4em] leading-snug font-semibold first:mt-0 last:mb-0">{children}</p>
  ),
  h4: ({ children }) => (
    <p className="mt-1.5 mb-[0.35em] text-[0.95em] leading-snug font-semibold first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h5: ({ children }) => (
    <p className="mt-1 mb-[0.3em] text-[0.9em] leading-snug font-semibold text-muted first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h6: ({ children }) => (
    <p className="mt-1 mb-[0.3em] text-[0.88em] leading-snug font-medium text-muted first:mt-0 last:mb-0">
      {children}
    </p>
  ),
};

const NOTES_COMPONENTS: Components = {
  ...SHARED_COMPONENTS,
  em: ({ children }) => <em className="italic">{children}</em>,
  h1: ({ children }) => (
    <h3 className="mt-3 mb-1.5 text-base font-semibold tracking-tight first:mt-0">{children}</h3>
  ),
  h2: ({ children }) => (
    <h4 className="mt-2.5 mb-1 text-[15px] font-semibold tracking-tight first:mt-0">{children}</h4>
  ),
  h3: ({ children }) => <h5 className="mt-2 mb-1 text-sm font-semibold first:mt-0">{children}</h5>,
  h4: ({ children }) => (
    <h6 className="mt-2 mb-1 text-sm font-medium text-muted first:mt-0">{children}</h6>
  ),
};

/** Replaces {{char}} and {{user}} macros cleanly for previewing character cards. */
export function resolvePreviewMacros(
  text: string,
  names: { charName: string; userName?: string },
): string {
  const user = names.userName?.trim() || "You";
  return text
    .replace(/\{\{char\.name\}\}/gi, names.charName)
    .replace(/\{\{char\}\}/gi, names.charName)
    .replace(/\{\{user\}\}/gi, user);
}

/**
 * Safe, GFM-capable Markdown renderer for both roleplay prose (`mode="prose"`) and card/note
 * documentation (`mode="notes"`). Auto-heals incomplete syntax while streaming via `remend`.
 */
export const RichMarkdown = memo(function RichMarkdown({
  text,
  mode = "notes",
  isStreaming = false,
  className,
}: {
  text: string;
  mode?: "prose" | "notes";
  isStreaming?: boolean;
  className?: string;
}) {
  const content = useMemo(() => (isStreaming ? remend(text) : text), [text, isStreaming]);
  return (
    <div className={cx(mode === "prose" ? "inn-prose" : "inn-notes", className)}>
      <Markdown
        remarkPlugins={mode === "prose" ? PROSE_PLUGINS : NOTES_PLUGINS}
        disallowedElements={NO_PICTURES}
        urlTransform={urlTransform}
        components={mode === "prose" ? PROSE_COMPONENTS : NOTES_COMPONENTS}
      >
        {content}
      </Markdown>
    </div>
  );
});
