import {
  type CardImageEdit,
  normalizeCardImagesWithEdits,
  type RevealLook,
  type StreamReveal,
} from "@thelazyinn/core";
import type { Tone } from "@thelazyinn/sdk";
import { ImageIcon, ImageOff } from "lucide-react";
import { memo, useMemo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remend from "remend";
import { ask, platform } from "../lib/engine";
import { go } from "../lib/nav";
import { useSettings } from "../lib/settings";
import type { ResolvedMark } from "../screens/addons/AddonDraw";
import { remarkDialogue } from "../screens/story/dialogue";
import { remarkMarks } from "../screens/story/marks";
import { remarkWordReveal } from "../screens/story/streamReveal";
import { Button, cx } from "./controls";
import { useFeedback } from "./overlays";

const PROSE_PLUGINS = [remarkGfm, remarkBreaks, remarkDialogue];
const PROSE_SMOOTH_PLUGINS = [remarkGfm, remarkBreaks, remarkDialogue, () => remarkWordReveal(0)];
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
    <blockquote className="mb-[0.75em] rounded-r-part border-l-2 border-dialogue/50 bg-surface/60 px-3.5 py-1.5 text-muted last:mb-0">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="rounded-tail bg-accent/80 px-1.5 py-0.5 font-mono text-[0.86em] text-text">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="mb-[0.75em] overflow-x-auto rounded-control border border-hairline bg-surface p-3 font-mono text-[0.84em] leading-relaxed last:mb-0 touch:p-4">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mb-[0.75em] overflow-x-auto rounded-control border border-hairline last:mb-0">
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
    <p className="mt-2 mb-[0.5em] text-[1.15em] leading-normal font-semibold tracking-tight first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h2: ({ children }) => (
    <p className="mt-2 mb-[0.45em] text-[1.08em] leading-normal font-semibold tracking-tight first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h3: ({ children }) => (
    <p className="mt-1.5 mb-[0.4em] leading-normal font-semibold first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h4: ({ children }) => (
    <p className="mt-1.5 mb-[0.35em] text-[0.95em] leading-normal font-semibold first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h5: ({ children }) => (
    <p className="mt-1 mb-[0.3em] text-[0.9em] leading-normal font-semibold text-muted first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h6: ({ children }) => (
    <p className="mt-1 mb-[0.3em] text-[0.88em] leading-normal font-medium text-muted first:mt-0 last:mb-0">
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
    <h4 className="mt-2.5 mb-1 text-sm font-semibold tracking-tight first:mt-0">{children}</h4>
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

const MARK_TONE: Record<Tone, string> = {
  accent: "rounded-tail bg-accent/70 px-0.5 text-text",
  good: "text-primary",
  warning: "text-dialogue",
  danger: "text-danger",
};

function MarkSpan({
  mark,
  chatId,
  messageId,
  children,
}: {
  mark: ResolvedMark | undefined;
  chatId?: string;
  messageId?: string;
  children?: React.ReactNode;
}) {
  const { attempt } = useFeedback();
  const [revealed, setRevealed] = useState(false);
  if (!mark) return <>{children}</>;
  const isBlurred = Boolean(mark.style?.blur && !revealed);
  const cls = cx(
    mark.style?.tone && MARK_TONE[mark.style.tone],
    mark.style?.bold && "font-semibold",
    mark.style?.italic && "italic",
    mark.style?.blur && "transition-[filter]",
    isBlurred && "cursor-pointer rounded-tail bg-accent/50 px-1 blur-[5px] select-none",
    mark.onPress && "cursor-pointer underline decoration-dotted underline-offset-2",
  );
  const onPress = mark.onPress;
  if (onPress && chatId && messageId) {
    return (
      <button
        type="button"
        title={mark.tip}
        onClick={() => {
          if (mark.style?.blur) setRevealed(true);
          void attempt(() =>
            ask("addons.markAction", {
              addonId: mark.addonId,
              markId: mark.markId,
              chatId,
              messageId,
              action: {
                action: onPress.action,
                ...(onPress.value !== undefined && { value: onPress.value }),
                inputs: {},
              },
            }),
          );
        }}
        className={cx("inline text-left", cls)}
      >
        {children}
      </button>
    );
  }
  if (mark.style?.blur) {
    return (
      <button
        type="button"
        title={mark.tip}
        onClick={() => setRevealed((v) => !v)}
        className={cx("inline text-left", cls)}
      >
        {children}
      </button>
    );
  }
  return (
    <span title={mark.tip} className={cls || undefined}>
      {children}
    </span>
  );
}

function httpsHostOf(src: string): string | null {
  try {
    const parsed = new URL(src);
    return parsed.protocol === "https:" ? parsed.host : null;
  } catch {
    return null;
  }
}

/** HTTPS card image with opt-in click-to-load placeholder, click-to-expand view, and error fallback. */
function ExternalImage({ src, alt }: { src: string; alt?: string }) {
  const autoLoad = useSettings()?.autoLoadCardImages ?? false;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [isBig, setBig] = useState(false);
  const host = httpsHostOf(src);
  if (!host) return null;

  if (!autoLoad && !loaded) {
    return (
      <span className="my-2 flex max-w-sm flex-wrap items-center gap-3 rounded-control border border-hairline bg-surface px-3 py-2.5 font-sans not-italic touch:px-4 touch:py-3">
        <ImageIcon className="size-4 shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-label font-medium text-text">External image</span>
          <span className="block truncate text-xs text-muted">{host}</span>
          <button
            type="button"
            onClick={() => go("settings", "app")}
            className="mt-0.5 block text-left text-tiny text-muted underline decoration-line underline-offset-2 transition-colors hover:text-text"
          >
            Auto-load in Settings → This app
          </button>
        </span>
        <Button size="xs" look="tint" onClick={() => setLoaded(true)}>
          Load image
        </Button>
      </span>
    );
  }

  if (failed) {
    return (
      <span className="my-2 inline-flex max-w-full flex-wrap items-center gap-2 rounded-control border border-hairline bg-surface px-3 py-2 font-sans text-xs not-italic text-muted touch:px-4 touch:py-3">
        <ImageOff className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0">Couldn't load image from {host}.</span>
        <button
          type="button"
          onClick={() => setFailed(false)}
          className="text-primary underline decoration-primary/45 underline-offset-2 hover:decoration-primary"
        >
          Retry
        </button>
        <button
          type="button"
          onClick={() => openExternal(src)}
          className="text-primary underline decoration-primary/45 underline-offset-2 hover:decoration-primary"
        >
          Open link
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setBig((was) => !was)}
      aria-label={isBig ? "Make the picture smaller" : "Show the picture larger"}
      className="my-2 block max-w-full overflow-hidden rounded-control border border-hairline bg-surface"
    >
      <img
        src={src}
        alt={alt?.trim() || "Image from card"}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cx("max-w-full object-contain", isBig ? "max-h-[80dvh]" : "max-h-64")}
      />
    </button>
  );
}

const MarkdownImage: Components["img"] = ({ src, alt }) =>
  src ? <ExternalImage key={src} src={src} alt={alt} /> : null;

const PROSE_IMAGES_COMPONENTS: Components = { ...PROSE_COMPONENTS, img: MarkdownImage };
const NOTES_IMAGES_COMPONENTS: Components = { ...NOTES_COMPONENTS, img: MarkdownImage };

function remapMarks(
  marks: readonly ResolvedMark[],
  edits: readonly CardImageEdit[],
): ResolvedMark[] {
  const mapPoint = (pos: number): number => {
    let shift = 0;
    for (const edit of edits) {
      if (pos <= edit.start) break;
      if (pos < edit.end) return edit.start + shift;
      shift += edit.replacementLength - (edit.end - edit.start);
    }
    return pos + shift;
  };
  const next: ResolvedMark[] = [];
  for (const mark of marks) {
    const start = mapPoint(mark.start);
    const end = mapPoint(mark.end);
    if (end > start) next.push({ ...mark, start, end });
  }
  return next;
}

/**
 * Safe, GFM-capable Markdown renderer for both roleplay prose (`mode="prose"`) and card/note
 * documentation (`mode="notes"`). Auto-heals incomplete syntax while streaming via `remend`.
 */
export const RichMarkdown = memo(function RichMarkdown({
  text,
  mode = "notes",
  allowImages = false,
  isStreaming = false,
  reveal = "instant",
  revealLook = "focus",
  staticWords = 0,
  marks,
  chatId,
  messageId,
  className,
}: {
  text: string;
  mode?: "prose" | "notes";
  /** Opt-in for static card content and opening greetings. Never enable for addons or AI replies. */
  allowImages?: boolean;
  isStreaming?: boolean;
  reveal?: StreamReveal;
  revealLook?: RevealLook;
  staticWords?: number;
  marks?: ResolvedMark[];
  chatId?: string;
  messageId?: string;
  className?: string;
}) {
  const isLiveReveal = mode === "prose" && reveal !== "instant";
  const { content, edits } = useMemo(() => {
    const base = isStreaming || reveal === "smooth" ? remend(text) : text;
    if (allowImages && !isStreaming) {
      const normalized = normalizeCardImagesWithEdits(base);
      return { content: normalized.text, edits: normalized.edits };
    }
    return { content: base, edits: [] as CardImageEdit[] };
  }, [text, isStreaming, reveal, allowImages]);
  const mappedMarks = useMemo(
    () => (marks && marks.length > 0 && edits.length > 0 ? remapMarks(marks, edits) : marks),
    [marks, edits],
  );
  const plugins = useMemo(() => {
    if (mode !== "prose") return NOTES_PLUGINS;
    if (reveal === "smooth") {
      return staticWords > 0
        ? [remarkGfm, remarkBreaks, remarkDialogue, () => remarkWordReveal(staticWords)]
        : PROSE_SMOOTH_PLUGINS;
    }
    if (mappedMarks && mappedMarks.length > 0 && !isStreaming && !isLiveReveal) {
      return [remarkGfm, remarkBreaks, () => remarkMarks(mappedMarks), remarkDialogue];
    }
    return PROSE_PLUGINS;
  }, [mode, mappedMarks, isStreaming, isLiveReveal, reveal, staticWords]);

  const components = useMemo((): Components => {
    const base = allowImages
      ? mode === "prose"
        ? PROSE_IMAGES_COMPONENTS
        : NOTES_IMAGES_COMPONENTS
      : mode === "prose"
        ? PROSE_COMPONENTS
        : NOTES_COMPONENTS;
    if (!mappedMarks || mappedMarks.length === 0) return base;
    return {
      ...base,
      "inn-mark": ({ children, ...rest }: Record<string, unknown>) => {
        const index = Number(rest["data-mark"]);
        return (
          <MarkSpan mark={mappedMarks[index]} chatId={chatId} messageId={messageId}>
            {children as React.ReactNode}
          </MarkSpan>
        );
      },
    } as Components;
  }, [mode, allowImages, mappedMarks, chatId, messageId]);

  return (
    <div
      data-reveal={isLiveReveal ? revealLook : undefined}
      className={cx(
        mode === "prose" ? "inn-prose" : "inn-notes",
        mode === "prose" && (isStreaming || isLiveReveal) && "inn-prose-streaming",
        mode === "prose" && reveal === "paragraph" && "inn-reveal-paragraphs",
        className,
      )}
    >
      <Markdown
        remarkPlugins={plugins}
        disallowedElements={allowImages ? undefined : NO_PICTURES}
        urlTransform={urlTransform}
        components={components}
      >
        {content}
      </Markdown>
    </div>
  );
});
