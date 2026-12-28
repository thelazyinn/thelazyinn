import { type Frame, openFrame } from "@thelazyinn/core";
import type { JsonValue, Screen } from "@thelazyinn/sdk";
import { useEffect, useId, useRef, useState } from "react";
import { ask, useEngineEvent } from "../../lib/engine";
import { cx } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { makeGate } from "./notices";

export const OPEN_NOTE = "addon-panel-open";
const THEME_NAMES = [
  "bg",
  "card",
  "border",
  "accent",
  "primary",
  "text",
  "dialogue",
  "narration",
  "danger",
] as const;

export function themeColours(): Record<string, string> {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return {
    mode: root.dataset.mode === "light" ? "light" : "dark",
    ...Object.fromEntries(THEME_NAMES.map((n) => [n, style.getPropertyValue(`--inn-${n}`).trim()])),
  };
}

export function currentScreen(): Screen {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const size = width >= 1024 ? "desktop" : width >= 768 ? "tablet" : "phone";
  const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  return { size, width, height, touch };
}

export type SpotRect = { x: number; y: number; width: number; height: number };
export type SpotId = "belowHeader" | "aboveBox" | "latestFooter";

const SPOT_IDS = new Set<SpotId>(["belowHeader", "aboveBox", "latestFooter"]);

function isValidRect(value: unknown): value is SpotRect {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.x === "number" &&
    Number.isFinite(r.x) &&
    typeof r.y === "number" &&
    Number.isFinite(r.y) &&
    typeof r.width === "number" &&
    Number.isFinite(r.width) &&
    r.width >= 0 &&
    typeof r.height === "number" &&
    Number.isFinite(r.height) &&
    r.height >= 0
  );
}

/** One sandboxed frame of an addon. Runs on phone, tablet, and desktop alike. */
export function OwnPanel({
  addonId,
  frameId,
  data = null,
  messageId = null,
  height,
  fill = false,
  watchHealth = false,
  onAnswer,
  onClose,
  onSpot,
  onProblem,
}: {
  addonId: string;
  frameId: string;
  data?: JsonValue;
  messageId?: string | null;
  height?: number;
  fill?: boolean;
  watchHealth?: boolean;
  onAnswer?: (value: JsonValue) => void;
  onClose?: () => void;
  onSpot?: (id: SpotId, area: SpotRect | null) => void;
  onProblem?: (reason: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<Frame>(undefined);
  const copy = useId();
  const { showError } = useFeedback();
  const [problem, setProblem] = useState<string>();
  const [isOpen, setIsOpen] = useState(false);
  const dataRef = useRef(data);
  dataRef.current = data;
  const onAnswerRef = useRef(onAnswer);
  const onCloseRef = useRef(onClose);
  const onSpotRef = useRef(onSpot);
  const onProblemRef = useRef(onProblem);
  onAnswerRef.current = onAnswer;
  onCloseRef.current = onClose;
  onSpotRef.current = onSpot;
  onProblemRef.current = onProblem;

  useEffect(() => {
    frame.current?.port.postMessage(JSON.stringify({ t: "data", d: data ?? null }));
  }, [data]);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      frame.current?.port.postMessage(JSON.stringify({ t: "theme", d: themeColours() }));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "data-mode"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    let isWanted = true;
    let opened: Frame | undefined;
    let lastError = 0;
    let pingSeq = 0;
    let waitingPong: number | null = null;
    let pingInterval: ReturnType<typeof setInterval> | undefined;
    let pongTimeout: ReturnType<typeof setTimeout> | undefined;
    const gate = makeGate();
    const fail = (reason: string) => {
      if (!isWanted) return;
      setProblem(reason);
      onProblemRef.current?.(reason);
    };
    const clear = () => {
      if (localStorage.getItem(OPEN_NOTE) === addonId) localStorage.removeItem(OPEN_NOTE);
    };
    localStorage.setItem(OPEN_NOTE, addonId);
    // A page that is still able to say goodbye wasn't frozen by the frame.
    window.addEventListener("pagehide", clear);
    (async () => {
      const loaded = await ask("addons.frame", { addonId, frameId });
      const first = dataRef.current;
      const made = await openFrame(
        parent,
        {
          mode: "frame",
          code: loaded.code,
          css: loaded.css,
          data: first,
          theme: themeColours(),
          screen: currentScreen(),
          assets: loaded.assets,
        },
        fail,
        { allowWasm: loaded.wasm },
      );
      if (!isWanted) return made.remove();
      opened = made;
      frame.current = made;
      // Changes that came while it was opening had nowhere to go.
      made.port.postMessage(JSON.stringify({ t: "theme", d: themeColours() }));
      if (dataRef.current !== first) {
        made.port.postMessage(JSON.stringify({ t: "data", d: dataRef.current ?? null }));
      }
      made.element.title = loaded.title;
      made.port.onmessage = (event) => {
        clear();
        if (!gate(event.data)) return;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }
        if (parsed.t === "pong" && typeof parsed.id === "number" && parsed.id === waitingPong) {
          waitingPong = null;
          clearTimeout(pongTimeout);
          return;
        }
        if (parsed.t === "call" && typeof parsed.id === "number" && typeof parsed.m === "string") {
          const callId = parsed.id;
          const args = Array.isArray(parsed.a) ? parsed.a : [];
          ask("addons.frameCall", { addonId, frameId, method: parsed.m, args }).then(
            (r) => made.port.postMessage(JSON.stringify({ t: "reply", id: callId, r })),
            (error) => {
              const code =
                error && typeof error === "object" && "code" in error
                  ? String(error.code)
                  : "INTERNAL_ERROR";
              const message = error instanceof Error ? error.message : String(error);
              made.port.postMessage(
                JSON.stringify({ t: "reply", id: callId, e: { code, message } }),
              );
            },
          );
          return;
        }
        if (parsed.t === "answer") {
          onAnswerRef.current?.((parsed.v ?? null) as JsonValue);
          return;
        }
        if (parsed.t === "close") {
          onCloseRef.current?.();
          return;
        }
        if (
          parsed.t === "spot" &&
          typeof parsed.id === "string" &&
          SPOT_IDS.has(parsed.id as SpotId)
        ) {
          if (parsed.area === null || isValidRect(parsed.area)) {
            onSpotRef.current?.(parsed.id as SpotId, parsed.area);
          }
          return;
        }
        if (parsed.t === "msg") {
          ask("addons.frameMessage", {
            addonId,
            frameId,
            copy,
            messageId,
            data: (parsed.d ?? null) as JsonValue,
          }).catch((error) => {
            if (Date.now() - lastError > 5_000) showError(error);
            lastError = Date.now();
          });
        }
      };
      if (watchHealth) {
        pingInterval = setInterval(() => {
          if (!isWanted || waitingPong !== null) return;
          pingSeq += 1;
          waitingPong = pingSeq;
          made.port.postMessage(JSON.stringify({ t: "ping", id: pingSeq }));
          pongTimeout = setTimeout(() => {
            if (isWanted && waitingPong !== null) fail("It stopped answering");
          }, 2_500);
        }, 3_000);
      }
      setIsOpen(true);
      setTimeout(clear, 1_500);
    })().catch((error) => {
      clear();
      if (isWanted) {
        const message = error instanceof Error ? error.message : "The frame couldn't start";
        fail(message);
        if (!onProblemRef.current) showError(error);
      }
    });
    return () => {
      isWanted = false;
      window.removeEventListener("pagehide", clear);
      clearInterval(pingInterval);
      clearTimeout(pongTimeout);
      opened?.remove();
      frame.current = undefined;
      if (localStorage.getItem(OPEN_NOTE) === addonId) localStorage.removeItem(OPEN_NOTE);
    };
  }, [addonId, frameId, copy, messageId, watchHealth, showError]);

  useEngineEvent("addon", (event) => {
    if (event.addonId !== addonId) return;
    if (
      event.kind === "frameMessage" &&
      event.frameId === frameId &&
      (!event.copy || event.copy === copy)
    ) {
      frame.current?.port.postMessage(JSON.stringify({ t: "msg", d: event.data }));
    } else if (event.kind === "frameEvent") {
      frame.current?.port.postMessage(
        JSON.stringify({ t: "event", name: event.event, d: event.data }),
      );
    }
  });

  return (
    <div className={fill ? "flex h-full min-h-0 flex-col" : undefined}>
      {problem && !onProblem && (
        <p role="alert" className={cx("text-sm text-danger", fill ? "p-3" : "mb-2")}>
          The panel stopped: {problem}
        </p>
      )}
      {!isOpen && !problem && (
        <p className={fill ? "px-3 py-2 text-sm text-muted" : "mb-2 text-sm text-muted"}>
          Opening…
        </p>
      )}
      <div
        ref={host}
        className={cx(
          "overflow-hidden bg-bg",
          fill
            ? "min-h-0 flex-1"
            : height !== undefined
              ? "rounded-control"
              : "h-[60dvh] rounded-control border border-line",
        )}
        style={fill || height === undefined ? undefined : { height }}
      />
    </div>
  );
}
