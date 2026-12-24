import type { StreamReveal } from "@thelazyinn/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const WORD_TOKEN = /\S+|\s+/g;
const WHITESPACE = /\s/;
const BLOCK_PREFIX = /^(?:#{1,6}|>+|[-*+]|\d+[.)])$/;
const MAX_WORD_RUN = 18;
const INITIAL_ANIMATE_MAX = 80;
// Longer than the longest reveal in index.css, so the last words finish theirs.
const WORD_SETTLE_MS = 940;
const PARAGRAPH_SETTLE_MS = 940;

const DEFAULT_WORDS_PER_SEC = 14;
const MIN_WORDS_PER_SEC = 8;
const MAX_WORDS_PER_SEC = 75;
const MIN_SAMPLE_SEC = 0.035;
const MAX_SETTLE_SEC = 0.55;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Counts non-whitespace word tokens in a string. */
export function countWords(text: string): number {
  let count = 0;
  for (const match of text.matchAll(WORD_TOKEN)) {
    if (!WHITESPACE.test(match[0][0] ?? "")) count += 1;
  }
  return count;
}

function isLineStartPrefix(text: string, wordStart: number, wordEnd: number): boolean {
  const token = text.slice(wordStart, wordEnd);
  if (!BLOCK_PREFIX.test(token)) return false;
  let i = wordStart - 1;
  while (i >= 0 && text[i] !== "\n" && text[i] !== "\r") {
    const ch = text[i] ?? "";
    if (ch !== " " && ch !== "\t" && ch !== ">") return false;
    i -= 1;
  }
  return true;
}

/**
 * Advances by `wordCount` whole words from `from` so words never appear chopped in half.
 * Caps unspaced runs (CJK, long URLs) at `MAX_WORD_RUN` characters per word step and keeps
 * line-start Markdown block prefixes (`*`, `-`, `>`, `#`, `1.`) paired with their first word.
 */
export function advanceWords(
  text: string,
  from: number,
  wordCount: number,
  holdBarePrefix = false,
): number {
  let pos = Math.min(text.length, Math.max(0, from));
  for (let i = 0; i < wordCount && pos < text.length; i += 1) {
    const stepStart = pos;
    while (pos < text.length && WHITESPACE.test(text[pos] ?? "")) pos += 1;
    while (pos < text.length) {
      const wordStart = pos;
      const limit = Math.min(text.length, pos + MAX_WORD_RUN);
      while (pos < limit && !WHITESPACE.test(text[pos] ?? "")) pos += 1;
      const wordEnd = pos;
      while (pos < text.length && (text[pos] === " " || text[pos] === "\t")) pos += 1;
      if (!isLineStartPrefix(text, wordStart, wordEnd)) break;
      if (pos >= text.length) {
        if (holdBarePrefix) return stepStart;
        break;
      }
      if (text[pos] === "\n" || text[pos] === "\r") break;
    }
  }
  return pos;
}

export type RatePacer = {
  /** Exponential moving average of incoming words/sec from the AI stream. */
  wordsPerSec: number;
  /** Fractional word budget accumulated across animation frames. */
  budget: number;
  /** Timestamp (ms) of the last rate sample. */
  lastArrivalAt: number;
  /** Observed word count at `lastArrivalAt`. */
  lastWordCount: number;
  /** Constant drain rate locked when streaming ends so the tail finishes evenly. */
  settleRate?: number;
};

export function createRatePacer(nowMs: number, initialWords = 0): RatePacer {
  return {
    wordsPerSec: DEFAULT_WORDS_PER_SEC,
    budget: 1,
    lastArrivalAt: nowMs,
    lastWordCount: initialWords,
  };
}

/** Updates the smoothed incoming word-rate estimate when new streaming text arrives. */
export function recordArrival(pacer: RatePacer, totalWords: number, nowMs: number): RatePacer {
  const added = totalWords - pacer.lastWordCount;
  if (added <= 0) return pacer;
  const dtSec = (nowMs - pacer.lastArrivalAt) / 1000;
  if (dtSec < MIN_SAMPLE_SEC) return pacer;
  const instantRate = clamp(added / dtSec, MIN_WORDS_PER_SEC, MAX_WORDS_PER_SEC);
  return {
    ...pacer,
    wordsPerSec: pacer.wordsPerSec * 0.7 + instantRate * 0.3,
    lastArrivalAt: nowMs,
    lastWordCount: totalWords,
  };
}

/**
 * Advances one animation frame using the measured incoming word rate.
 * Emits single words at a steady cadence regardless of 60Hz/120Hz display refresh or bursty SSE.
 */
export function advanceRatePacer(
  pacer: RatePacer,
  text: string,
  shown: number,
  dtMs: number,
  isStreaming: boolean,
): { nextShown: number; pacer: RatePacer; held?: boolean } {
  if (shown >= text.length) {
    return {
      nextShown: text.length,
      pacer: { ...pacer, budget: Math.min(pacer.budget, 0.85) },
    };
  }

  const remainingWords = Math.max(1, countWords(text.slice(shown)));
  let rate: number;
  let settleRate = pacer.settleRate;
  if (isStreaming) {
    settleRate = undefined;
    const targetBuffer = Math.max(2, pacer.wordsPerSec * 0.25);
    if (remainingWords > targetBuffer) {
      const spring = (remainingWords - targetBuffer) * 1.4;
      rate = clamp(pacer.wordsPerSec + spring, MIN_WORDS_PER_SEC, MAX_WORDS_PER_SEC);
    } else if (remainingWords <= 2) {
      rate = clamp(pacer.wordsPerSec * 0.85, MIN_WORDS_PER_SEC, MAX_WORDS_PER_SEC);
    } else {
      rate = clamp(pacer.wordsPerSec, MIN_WORDS_PER_SEC, MAX_WORDS_PER_SEC);
    }
  } else {
    settleRate ??= clamp(
      Math.max(pacer.wordsPerSec * 1.25, remainingWords / MAX_SETTLE_SEC),
      14,
      90,
    );
    rate = settleRate;
  }

  const dtSec = clamp(dtMs, 1, 64) / 1000;
  const budget = pacer.budget + dtSec * rate;
  const release = Math.floor(budget);
  if (release <= 0) {
    return { nextShown: shown, pacer: { ...pacer, budget, settleRate } };
  }

  const nextShown = advanceWords(text, shown, release, isStreaming);
  if (nextShown === shown) {
    return {
      nextShown: shown,
      pacer: { ...pacer, budget: Math.min(budget, 1), settleRate },
      held: true,
    };
  }
  return {
    nextShown,
    pacer: { ...pacer, budget: budget - release, settleRate },
  };
}

/**
 * Splits streaming prose into completed paragraphs (terminated by a blank line outside fenced code
 * blocks) and a flag indicating whether an incomplete trailing paragraph is still arriving.
 */
export function completedParagraphPrefix(text: string): { shown: string; hasPending: boolean } {
  let fence: { char: string; count: number } | null = null;
  let cut = 0;
  let sawContentSinceCut = false;
  let index = 0;

  while (index < text.length) {
    const nl = text.indexOf("\n", index);
    const hasNewline = nl !== -1;
    const lineEnd = hasNewline ? nl : text.length;
    const rawLine = text.slice(index, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const trimmed = line.trim();

    if (fence) {
      const closeMatch = /^(`{3,}|~{3,})\s*$/.exec(trimmed);
      if (
        closeMatch?.[1] &&
        closeMatch[1][0] === fence.char &&
        closeMatch[1].length >= fence.count
      ) {
        fence = null;
      }
      sawContentSinceCut = true;
    } else {
      const openMatch = /^(`{3,}|~{3,})/.exec(trimmed);
      if (openMatch?.[1]) {
        fence = { char: openMatch[1][0] ?? "`", count: openMatch[1].length };
        sawContentSinceCut = true;
      } else if (trimmed.length === 0) {
        if (sawContentSinceCut && hasNewline) {
          cut = nl + 1;
          sawContentSinceCut = false;
        }
      } else {
        sawContentSinceCut = true;
      }
    }

    if (!hasNewline) break;
    index = nl + 1;
  }

  const shown = text.slice(0, cut).trimEnd();
  const hasPending = text.slice(cut).trim().length > 0;
  return { shown, hasPending };
}

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
};

const REVEAL_BLOCKS = new Set(["paragraph", "heading", "tableCell"]);
const REVEAL_UNTOUCHED = new Set(["code", "inlineCode", "html"]);

function splitIntoWordNodes(
  value: string,
  state: { index: number; staticWords: number },
): MdNode[] {
  const nodes: MdNode[] = [];
  for (const match of value.matchAll(WORD_TOKEN)) {
    const token = match[0];
    if (!token) continue;
    const isSpace = WHITESPACE.test(token[0] ?? "");
    if (isSpace) {
      nodes.push({ type: "text", value: token });
      continue;
    }
    const wordIndex = state.index;
    state.index += 1;
    if (wordIndex < state.staticWords) {
      nodes.push({ type: "text", value: token });
    } else {
      nodes.push({
        type: "innWord",
        data: { hName: "span", hProperties: { className: "inn-reveal-word" } },
        children: [{ type: "text", value: token }],
      });
    }
  }
  return nodes;
}

function wrapInlineWords(node: MdNode, state: { index: number; staticWords: number }): void {
  if (!node.children) return;
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && child.value) {
      const words = splitIntoWordNodes(child.value, state);
      if (child.data?.hName) {
        next.push({
          type: "innQuoted",
          data: { ...child.data },
          children: words,
        });
      } else {
        next.push(...words);
      }
    } else {
      if (!REVEAL_UNTOUCHED.has(child.type)) wrapInlineWords(child, state);
      next.push(child);
    }
  }
  node.children = next;
}

function walkRevealBlocks(node: MdNode, state: { index: number; staticWords: number }): void {
  if (REVEAL_BLOCKS.has(node.type)) wrapInlineWords(node, state);
  else for (const child of node.children ?? []) walkRevealBlocks(child, state);
}

/** Remark plugin: wraps newly arriving words in `.inn-reveal-word` spans without breaking `<q>` or Markdown. */
export function remarkWordReveal(staticWords = 0) {
  return (tree: MdNode) => walkRevealBlocks(tree, { index: 0, staticWords });
}

const reducedMotionQuery =
  typeof window !== "undefined" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
const subscribeReducedMotion = (listener: () => void) => {
  reducedMotionQuery?.addEventListener("change", listener);
  return () => reducedMotionQuery?.removeEventListener("change", listener);
};

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, () => reducedMotionQuery?.matches ?? false);
}

export type StreamRevealState = {
  shownText: string;
  activeReveal: StreamReveal;
  hasPendingParagraph: boolean;
  staticWords: number;
};

/**
 * Buffers and paces streaming prose according to the user's chosen reveal mode while leaving
 * already-saved messages untouched and respecting `prefers-reduced-motion`.
 */
export function useStreamReveal(
  text: string,
  isStreaming: boolean,
  mode: StreamReveal,
): StreamRevealState {
  const reducedMotion = useReducedMotion();
  const effectiveMode: StreamReveal = reducedMotion ? "instant" : mode;
  const wasStreamingRef = useRef(isStreaming);
  const staticWordsRef = useRef(
    isStreaming && text.length > INITIAL_ANIMATE_MAX ? countWords(text) : 0,
  );

  const initialShown =
    !isStreaming || effectiveMode !== "smooth" || text.length > INITIAL_ANIMATE_MAX
      ? text.length
      : 0;
  const [shownCount, setShownCount] = useState(initialShown);
  const [settling, setSettling] = useState<StreamReveal | null>(null);

  const textRef = useRef(text);
  const streamingRef = useRef(isStreaming);
  const shownRef = useRef(initialShown);
  const frameRef = useRef(0);
  const pacerRef = useRef<RatePacer>(
    createRatePacer(typeof performance !== "undefined" ? performance.now() : 0, countWords(text)),
  );
  textRef.current = text;
  streamingRef.current = isStreaming;

  useEffect(() => {
    return () => {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
    };
  }, []);

  useEffect(() => {
    if (isStreaming) {
      if (!wasStreamingRef.current) {
        wasStreamingRef.current = true;
        const currentText = textRef.current;
        const words = countWords(currentText);
        staticWordsRef.current = currentText.length > INITIAL_ANIMATE_MAX ? words : 0;
        pacerRef.current = createRatePacer(performance.now(), words);
        if (effectiveMode === "smooth") {
          const start = currentText.length > INITIAL_ANIMATE_MAX ? currentText.length : 0;
          shownRef.current = start;
          setShownCount(start);
        }
      }
      setSettling(null);
      return;
    }

    if (!wasStreamingRef.current) {
      shownRef.current = text.length;
      setShownCount(text.length);
      return;
    }

    if (effectiveMode === "instant") {
      wasStreamingRef.current = false;
      shownRef.current = text.length;
      setShownCount(text.length);
      setSettling(null);
      return;
    }

    if (effectiveMode === "paragraph") {
      setSettling("paragraph");
      const timer = setTimeout(() => {
        wasStreamingRef.current = false;
        setSettling(null);
      }, PARAGRAPH_SETTLE_MS);
      return () => clearTimeout(timer);
    }

    // Smooth mode: wait for the buffer to catch up, then let the final word fade settle.
    setSettling("smooth");
    if (shownCount >= text.length) {
      const timer = setTimeout(() => {
        wasStreamingRef.current = false;
        setSettling(null);
      }, WORD_SETTLE_MS);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isStreaming, effectiveMode, shownCount, text.length]);

  useEffect(() => {
    if (effectiveMode !== "smooth" || (!isStreaming && !wasStreamingRef.current)) {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
      shownRef.current = text.length;
      setShownCount(text.length);
      return;
    }

    pacerRef.current = recordArrival(
      pacerRef.current,
      countWords(textRef.current),
      performance.now(),
    );

    if (shownRef.current > text.length) {
      shownRef.current = text.length;
      setShownCount(text.length);
    }
    if (shownRef.current >= text.length || frameRef.current) return;

    let lastTime = performance.now();
    const tick = (now: number) => {
      const dt = now - lastTime;
      lastTime = now;
      const latestText = textRef.current;
      const clamped = Math.min(shownRef.current, latestText.length);
      const step = advanceRatePacer(
        pacerRef.current,
        latestText,
        clamped,
        dt,
        streamingRef.current,
      );
      pacerRef.current = step.pacer;
      if (step.nextShown !== shownRef.current) {
        shownRef.current = step.nextShown;
        setShownCount(step.nextShown);
      }
      if (step.nextShown < latestText.length && !step.held) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        frameRef.current = 0;
      }
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [effectiveMode, isStreaming, text.length]);

  if (
    effectiveMode === "instant" ||
    (!isStreaming && settling === null && !wasStreamingRef.current)
  ) {
    return {
      shownText: text,
      activeReveal: "instant",
      hasPendingParagraph: false,
      staticWords: 0,
    };
  }

  if (effectiveMode === "paragraph") {
    if (isStreaming) {
      const { shown, hasPending } = completedParagraphPrefix(text);
      return {
        shownText: shown,
        activeReveal: "paragraph",
        hasPendingParagraph: hasPending || shown.length === 0,
        staticWords: 0,
      };
    }
    return {
      shownText: text,
      activeReveal: settling === "paragraph" || wasStreamingRef.current ? "paragraph" : "instant",
      hasPendingParagraph: false,
      staticWords: 0,
    };
  }

  const safeCount = Math.min(shownCount, text.length);
  // `settling` is only set in an effect, so the ref covers the render where streaming ends.
  const stillAnimating =
    isStreaming || safeCount < text.length || settling === "smooth" || wasStreamingRef.current;
  return {
    shownText: stillAnimating ? text.slice(0, safeCount) : text,
    activeReveal: stillAnimating ? "smooth" : "instant",
    hasPendingParagraph: false,
    staticWords: staticWordsRef.current,
  };
}
