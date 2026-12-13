import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import { platform } from "../../lib/engine";
import { remarkDialogue } from "./dialogue";

const PLUGINS = [remarkBreaks, remarkDialogue];
const NO_PICTURES = ["img"];

/** Only plain web addresses. Anything else is shown as text. */
const urlTransform = (url: string) => (/^https?:\/\//i.test(url) ? url : "");

function open(address: string) {
  if (platform.desktop) void platform.desktop.openExternal(address);
  else window.open(address, "_blank", "noopener,noreferrer");
}

function Link({ href, children }: { href?: string; children?: React.ReactNode }) {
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
          open(href);
        }}
        className="text-primary underline underline-offset-2"
      >
        {children}
      </a>
      {!isSame && <span className="break-all text-sm text-muted"> ({shown})</span>}
    </>
  );
}

const COMPONENTS: Components = {
  em: ({ children }) => <em className="text-narration">{children}</em>,
  q: ({ children }) => (
    <q className="text-dialogue before:content-none after:content-none">{children}</q>
  ),
  a: Link,
  p: ({ children }) => <p className="mb-[0.8em] last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="mb-[0.8em] list-disc pl-6">{children}</ul>,
  ol: ({ children }) => <ol className="mb-[0.8em] list-decimal pl-6">{children}</ol>,
  blockquote: ({ children }) => (
    <blockquote className="mb-[0.8em] border-l-2 border-line pl-4 text-muted">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="rounded bg-accent px-1 font-mono text-[0.9em]">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="mb-[0.8em] overflow-x-auto rounded-xl bg-accent p-3 text-sm">{children}</pre>
  ),
  h1: ({ children }) => <p className="mb-[0.8em] text-xl font-semibold">{children}</p>,
  h2: ({ children }) => <p className="mb-[0.8em] text-lg font-semibold">{children}</p>,
  h3: ({ children }) => <p className="mb-[0.8em] font-semibold">{children}</p>,
};

/** A message's words: *actions* quiet, “dialogue” coloured, no pictures, no raw HTML. */
export const Prose = memo(function Prose({ text }: { text: string }) {
  return (
    <Markdown
      remarkPlugins={PLUGINS}
      disallowedElements={NO_PICTURES}
      urlTransform={urlTransform}
      components={COMPONENTS}
    >
      {text}
    </Markdown>
  );
});
