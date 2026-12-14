import { type Frame, openFrame } from "@thelazyinn/core";
import { useEffect, useRef, useState } from "react";
import { ask, useEngineEvent } from "../../lib/engine";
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
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    THEME_NAMES.map((n) => [n, style.getPropertyValue(`--inn-${n}`).trim()]),
  );
}

/** An addon's own drawing, in a closed-off frame. Its name is shown by whoever holds this. */
export function OwnPanel({
  addonId,
  fitsPhone,
  isWide,
}: {
  addonId: string;
  fitsPhone: boolean;
  isWide: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<Frame>(undefined);
  const { showError } = useFeedback();
  const [problem, setProblem] = useState<string>();
  const [isOpen, setIsOpen] = useState(false);
  const canShow = fitsPhone || isWide;

  useEffect(() => {
    const parent = host.current;
    if (!parent || !canShow) return;
    let isWanted = true;
    let opened: Frame | undefined;
    let lastError = 0;
    const gate = makeGate();
    const clear = () => {
      if (localStorage.getItem(OPEN_NOTE) === addonId) localStorage.removeItem(OPEN_NOTE);
    };
    localStorage.setItem(OPEN_NOTE, addonId);
    (async () => {
      const data = await ask("addons.ownPanel", { addonId });
      const made = await openFrame(
        parent,
        {
          mode: "panel",
          code: data.code,
          css: data.css,
          theme: themeColours(),
          assets: data.assets,
        },
        (reason) => isWanted && setProblem(reason),
      );
      if (!isWanted) return made.remove();
      opened = made;
      frame.current = made;
      made.element.title = data.title;
      made.element.className = "h-[60dvh] w-full rounded-xl border border-line bg-bg";
      made.port.onmessage = (event) => {
        clear();
        if (!gate(event.data)) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        ask("addons.panelMessage", { addonId, data: parsed as never }).catch((error) => {
          if (Date.now() - lastError > 5_000) showError(error);
          lastError = Date.now();
        });
      };
      setIsOpen(true);
      setTimeout(clear, 1_500);
    })().catch((error) => {
      clear();
      if (isWanted) showError(error);
    });
    return () => {
      isWanted = false;
      opened?.remove();
      frame.current = undefined;
      if (localStorage.getItem(OPEN_NOTE) === addonId) localStorage.removeItem(OPEN_NOTE);
    };
  }, [addonId, canShow, showError]);

  useEngineEvent("addon", (event) => {
    if (event.addonId === addonId && event.kind === "panelMessage") {
      frame.current?.port.postMessage(JSON.stringify(event.data));
    }
  });

  if (!canShow)
    return (
      <p className="text-sm text-muted">
        This panel is made for bigger screens. Open it on a tablet or computer.
      </p>
    );
  return (
    <div>
      {problem && (
        <p role="alert" className="mb-2 text-sm text-danger">
          The panel stopped: {problem}
        </p>
      )}
      {!isOpen && !problem && <p className="mb-2 text-sm text-muted">Opening…</p>}
      <div ref={host} />
    </div>
  );
}
