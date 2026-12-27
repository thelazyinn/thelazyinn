import {
  type ChatStyle,
  type ReadingFont,
  sanitizeChatCss,
  scopedFontFamily,
} from "@thelazyinn/core";
import type { Action, Look, Mark, Part, PartRule } from "@thelazyinn/sdk";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ask, type RequestResult, toError, useEngineEvent, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { useSettings } from "../../lib/settings";
import { FONTS } from "../../lib/theme";
import { Button } from "../../ui/controls";
import { AddonView } from "./AddonView";
import { type AddonInfo, isRunning, useAddonList } from "./addonStore";
import { classifyParts, matchesWhen, type WhenTarget } from "./drawLogic";

type View = RequestResult<"addons.part">;
type StoryDrawData = RequestResult<"addons.storyDraw">;

export type { WhenTarget };
export { matchesWhen };

export type ResolvedMark = Mark & {
  addonId: string;
  markId: string;
};

type StoryDrawContextValue = {
  chatId: string;
  chatStyle: ChatStyle;
  activeAddons: AddonInfo[];
  drawData: StoryDrawData | undefined;
  takeoverHidingBox: boolean;
};

const StoryDrawContext = createContext<StoryDrawContextValue | null>(null);

const assetCache = new Map<string, Promise<string>>();
function cachedAssetUrl(addonId: string, path: string): Promise<string> {
  const key = `${addonId}\n${path}`;
  let pending = assetCache.get(key);
  if (!pending) {
    pending = ask("addons.asset", { addonId, path }).then((blob) => URL.createObjectURL(blob));
    pending.catch(() => assetCache.delete(key));
    assetCache.set(key, pending);
  }
  return pending;
}

const loadedFonts = new Map<string, Promise<FontFace>>();
function loadAddonFont(addonId: string, name: string, file: string): Promise<FontFace> {
  const family = scopedFontFamily(addonId, name);
  const key = `${family}\n${file}`;
  let pending = loadedFonts.get(key);
  if (!pending) {
    pending = ask("addons.asset", { addonId, path: file })
      .then((blob) => blob.arrayBuffer())
      .then((buf) => {
        const face = new FontFace(family, buf);
        return face.load();
      })
      .then((face) => {
        if (typeof document !== "undefined" && "fonts" in document) {
          document.fonts.add(face);
        }
        return face;
      });
    pending.catch(() => loadedFonts.delete(key));
    loadedFonts.set(key, pending);
  }
  return pending;
}

export function StoryDrawProvider({
  chatId,
  takeoverCrashed,
  children,
}: {
  chatId: string;
  takeoverCrashed: boolean;
  children: ReactNode;
}) {
  const { list } = useAddonList();
  const chatStyle: ChatStyle = useSettings()?.chatStyle ?? "bubbles";
  const { data: drawData } = useQuery("addons.storyDraw", { chatId }, [
    "addons",
    "chats",
    "settings",
  ]);

  const activeAddons = useMemo(() => {
    const disabled = new Set(drawData?.disabledAddonIds ?? []);
    return (list ?? []).filter(
      (addon) =>
        isRunning(addon) && addon.manifest.worksIn.includes("story") && !disabled.has(addon.id),
    );
  }, [list, drawData]);

  // Apply sanitized addon chatCss and manifest fonts only while a story is open.
  const ownSheets = useRef<CSSStyleSheet[]>([]);
  useEffect(() => {
    const styles = drawData?.styles ?? [];
    let cancelled = false;

    for (const style of styles) {
      for (const font of style.fonts) {
        void loadAddonFont(style.addonId, font.name, font.file).catch(() => undefined);
      }
    }

    if (typeof document !== "undefined" && "adoptedStyleSheets" in document) {
      const nextSheets: CSSStyleSheet[] = [];
      for (const style of styles) {
        if (!style.css.trim()) continue;
        const safe = sanitizeChatCss(
          style.addonId,
          style.css,
          style.fonts.map((f) => f.name),
        );
        if (!safe) continue;
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(safe);
          nextSheets.push(sheet);
        } catch {
          // Skip invalid CSS cleanly.
        }
      }
      if (!cancelled) {
        const previous = new Set(ownSheets.current);
        const kept = document.adoptedStyleSheets.filter((s) => !previous.has(s));
        document.adoptedStyleSheets = [...kept, ...nextSheets];
        ownSheets.current = nextSheets;
      }
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined" && "adoptedStyleSheets" in document) {
        const previous = new Set(ownSheets.current);
        if (previous.size > 0) {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => !previous.has(s));
          ownSheets.current = [];
        }
      }
    };
  }, [drawData?.styles]);

  const activeTakeover = drawData?.takeover.active ?? null;
  const takeoverHidingBox = Boolean(activeTakeover && !activeTakeover.keepBox && !takeoverCrashed);

  const value = useMemo<StoryDrawContextValue>(
    () => ({ chatId, chatStyle, activeAddons, drawData, takeoverHidingBox }),
    [chatId, chatStyle, activeAddons, drawData, takeoverHidingBox],
  );
  return <StoryDrawContext value={value}>{children}</StoryDrawContext>;
}

export function useStoryDraw(): StoryDrawContextValue | null {
  return useContext(StoryDrawContext);
}

export function useHasPartRules(part: Part, when?: WhenTarget): boolean {
  const ctx = useStoryDraw();
  return useMemo(() => {
    if (!ctx) return false;
    return ctx.activeAddons.some((addon) =>
      addon.parts.some((rule) => rule.part === part && matchesWhen(rule.when, when)),
    );
  }, [ctx, part, when]);
}

export function usePartRuleMatcher(part: Part): (when: WhenTarget) => boolean {
  const ctx = useStoryDraw();
  return (when) =>
    ctx?.activeAddons.some((addon) =>
      addon.parts.some((rule) => rule.part === part && matchesWhen(rule.when, when)),
    ) ?? false;
}

export function useIsAddonOnHere(): (addonId: string) => boolean {
  const ctx = useStoryDraw();
  return (addonId) => !ctx?.drawData?.disabledAddonIds.includes(addonId);
}

export function useIsPartReplaced(part: Part): boolean {
  const ctx = useStoryDraw();
  return useMemo(
    () =>
      ctx ? classifyParts(ctx.activeAddons, part, undefined, true).replacedBy !== undefined : false,
    [ctx, part],
  );
}

export function useIsPartHidden(part: Part, when?: WhenTarget): boolean {
  const ctx = useStoryDraw();
  return useMemo(() => {
    if (!ctx) return false;
    const allowHide = part !== "chat.box" || ctx.takeoverHidingBox;
    return classifyParts(ctx.activeAddons, part, when, allowHide).isHidden;
  }, [ctx, part, when]);
}

function AddonPartView({
  addon,
  partId,
  how,
  chatId,
  messageId,
  callId,
  isVisible,
  skipLiveRefresh,
  original,
  fallback,
  label,
}: {
  addon: AddonInfo;
  partId: string;
  how: PartRule["how"];
  chatId: string;
  messageId?: string;
  callId?: string;
  isVisible: boolean;
  skipLiveRefresh?: boolean;
  original?: ReactNode;
  fallback?: ReactNode;
  label?: string;
}) {
  const [state, setState] = useState<{
    view?: View;
    settled?: boolean;
    error?: unknown;
  }>({});
  const run = useRef(0);
  const isStale = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const skipLiveRef = useRef(skipLiveRefresh);
  skipLiveRef.current = skipLiveRefresh;
  const loadedFor = useRef<() => Promise<void>>(undefined);

  const load = useCallback(async () => {
    run.current += 1;
    const mine = run.current;
    isStale.current = false;
    try {
      const view = await ask("addons.part", {
        addonId: addon.id,
        partId,
        chatId,
        ...(messageId && { messageId }),
        ...(callId && { callId }),
      });
      if (mine === run.current) setState({ view, settled: true });
    } catch (error) {
      if (mine === run.current) {
        setState((prev) => ({ view: prev.view, settled: true, error }));
      }
    }
  }, [addon.id, partId, chatId, messageId, callId]);

  const later = useCallback(() => {
    isStale.current = true;
    if (!isVisible) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 120);
  }, [load, isVisible]);

  useEffect(() => {
    if (loadedFor.current !== load) isStale.current = true;
    loadedFor.current = load;
    if (isVisible && isStale.current) void load();
    return () => clearTimeout(timer.current);
  }, [isVisible, load]);

  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );

  useEngineEvent("addon", (event) => {
    if (event.addonId === addon.id && event.kind === "refresh") later();
  });
  useEngineEvent("changed", ({ what, ids }) => {
    if (what === "messages" && ids.includes(chatId) && !skipLiveRef.current) later();
  });

  const onAction = useCallback(
    async (action: Action) => {
      await ask("addons.partAction", {
        addonId: addon.id,
        partId,
        chatId,
        ...(messageId && { messageId }),
        ...(callId && { callId }),
        action,
      });
      await load();
    },
    [addon.id, partId, chatId, messageId, callId, load],
  );

  if (how === "replace") {
    if (!state.settled || state.error || !state.view) {
      return <>{fallback ?? null}</>;
    }
    return (
      <AddonView
        addonId={addon.id}
        messageId={messageId ?? null}
        view={state.view}
        onAction={onAction}
      />
    );
  }

  if (how === "wrap") {
    if (!state.settled || state.error || !state.view) {
      return <>{original ?? null}</>;
    }
    return (
      <AddonView
        addonId={addon.id}
        messageId={messageId ?? null}
        original={original}
        view={state.view}
        onAction={onAction}
      />
    );
  }

  if (state.error) {
    return (
      <p className="flex items-center gap-2 font-sans text-xs text-muted">
        {addon.name} couldn't draw this. {describeError(toError(state.error)).help}
        <Button look="quiet" className="min-h-8 px-2" onClick={() => void load()}>
          Try again
        </Button>
      </p>
    );
  }
  if (!state.view) return null;
  return (
    <div className="rounded-control border border-line bg-card p-2.5 font-sans touch:p-4">
      {label !== undefined ? (
        label && <p className="mb-1.5 text-tiny font-medium text-muted">{label}</p>
      ) : (
        <p className="mb-1.5 text-tiny font-medium text-muted">{addon.name}</p>
      )}
      <AddonView
        addonId={addon.id}
        messageId={messageId ?? null}
        view={state.view}
        onAction={onAction}
      />
    </div>
  );
}

/** Whether the element given to the returned ref is on screen or close to it. */
export function useIsNear(): [boolean, (element: HTMLElement | null) => void] {
  const [isNear, setIsNear] = useState(false);
  // State, because drawing around an element puts a new one in its place.
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const watcher = new IntersectionObserver(
      (entries) => setIsNear(entries.at(-1)?.isIntersecting ?? false),
      { rootMargin: "350px 0px" },
    );
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [element]);
  return [isNear, setElement];
}

/** Keeps what was drawn when it scrolls away, but lets it draw again only when it's near. */
function WhenNear({ children }: { children: (isVisible: boolean) => ReactNode }) {
  const [isNear, ref] = useIsNear();
  return <div ref={ref}>{children(isNear)}</div>;
}

/** Composes app parts with matching `before`/`after`/`wrap`/`replace`/`hide` rules. */
export function PartSlot({
  part,
  when,
  messageId,
  callId,
  lazy = false,
  isStreaming = false,
  className,
  wrapperAttrs,
  fallback,
  children,
}: {
  part: Part;
  when?: WhenTarget;
  messageId?: string;
  callId?: string;
  lazy?: boolean;
  isStreaming?: boolean;
  className?: string;
  wrapperAttrs?: Record<string, string | undefined>;
  fallback?: ReactNode;
  children?: ReactNode;
}) {
  const ctx = useStoryDraw();
  const content = children ?? fallback ?? null;

  const plan = useMemo(() => {
    if (!ctx) return null;
    const allowHide = part !== "chat.box" || ctx.takeoverHidingBox;
    return classifyParts(ctx.activeAddons, part, when, allowHide);
  }, [ctx, part, when]);

  if (!ctx || !plan) {
    return content !== null ? (
      <div data-part={part} {...wrapperAttrs} className={className}>
        {content}
      </div>
    ) : null;
  }

  if (plan.isHidden) return null;

  const hasAddons =
    plan.replacedBy !== undefined ||
    plan.wrappers.length > 0 ||
    plan.before.length > 0 ||
    plan.after.length > 0;

  if (!hasAddons) {
    return content !== null ? (
      <div data-part={part} {...wrapperAttrs} className={className}>
        {content}
      </div>
    ) : null;
  }

  const renderContent = (isVisible: boolean) => {
    let core: ReactNode = plan.replacedBy ? (
      <AddonPartView
        addon={plan.replacedBy.addon}
        partId={plan.replacedBy.rule.id}
        how="replace"
        chatId={ctx.chatId}
        messageId={messageId}
        callId={callId}
        isVisible={isVisible}
        skipLiveRefresh={part === "message.body" && isStreaming}
        fallback={content}
      />
    ) : (
      content
    );

    // `wrap`: first in addonOrder is closest to content.
    for (const wrap of plan.wrappers) {
      core = (
        <AddonPartView
          key={`wrap:${wrap.addon.id}:${wrap.rule.id}`}
          addon={wrap.addon}
          partId={wrap.rule.id}
          how="wrap"
          chatId={ctx.chatId}
          messageId={messageId}
          callId={callId}
          isVisible={isVisible}
          skipLiveRefresh={part === "message.body" && isStreaming}
          original={core}
        />
      );
    }

    const beforeNodes = plan.before.map((item) => (
      <AddonPartView
        key={`before:${item.addon.id}:${item.rule.id}`}
        addon={item.addon}
        partId={item.rule.id}
        how="before"
        chatId={ctx.chatId}
        messageId={messageId}
        callId={callId}
        isVisible={isVisible}
      />
    ));

    const afterNodes = plan.after.map((item) => (
      <AddonPartView
        key={`after:${item.addon.id}:${item.rule.id}`}
        addon={item.addon}
        partId={item.rule.id}
        how="after"
        chatId={ctx.chatId}
        messageId={messageId}
        callId={callId}
        isVisible={isVisible}
      />
    ));

    return (
      <div data-part={part} {...wrapperAttrs} className={className}>
        {beforeNodes.length > 0 && (
          <div className="mb-2 flex flex-col gap-2 empty:hidden">{beforeNodes}</div>
        )}
        {core}
        {afterNodes.length > 0 && (
          <div className="mt-2 flex flex-col gap-2 empty:hidden">{afterNodes}</div>
        )}
      </div>
    );
  };

  if (lazy) {
    return <WhenNear>{renderContent}</WhenNear>;
  }
  return <>{renderContent(true)}</>;
}

/** Merges matching `inn.draw.look` rules for one message. */
export function useResolvedLook(when: WhenTarget): {
  boxStyle: CSSProperties | undefined;
  bodyStyle: CSSProperties | undefined;
  align: Look["align"];
  width: Look["width"];
  showPortrait: boolean;
  showName: boolean;
} {
  const ctx = useStoryDraw();
  const resolved = useMemo(() => {
    const merged: Look = {};
    let fontAddon: AddonInfo | undefined;
    let frameAddon: AddonInfo | undefined;
    for (const addon of ctx?.activeAddons ?? []) {
      for (const entry of addon.looks) {
        if (!matchesWhen(entry.when, when)) continue;
        Object.assign(merged, entry.look);
        if (entry.look.font !== undefined) fontAddon = addon;
        if (entry.look.frame !== undefined) frameAddon = addon;
      }
    }
    return { look: merged, fontAddon, frameAddon };
  }, [ctx?.activeAddons, when]);

  const { look, fontAddon, frameAddon } = resolved;
  const [frameUrl, setFrameUrl] = useState<string>();

  useEffect(() => {
    if (!look.frame || !frameAddon) {
      setFrameUrl(undefined);
      return;
    }
    let alive = true;
    void cachedAssetUrl(frameAddon.id, look.frame.asset).then(
      (url) => alive && setFrameUrl(url),
      () => alive && setFrameUrl(undefined),
    );
    return () => {
      alive = false;
    };
  }, [frameAddon, look.frame]);

  const boxStyle = useMemo<CSSProperties | undefined>(() => {
    const style: CSSProperties = {};
    let hasAny = false;
    if (look.background) {
      style.backgroundColor = look.background;
      hasAny = true;
    }
    if (look.border) {
      style.borderColor = look.border;
      hasAny = true;
    }
    if (look.corners !== undefined) {
      style.borderRadius = `${look.corners}px`;
      hasAny = true;
    }
    if (look.padding !== undefined) {
      style.padding = `${look.padding}px`;
      hasAny = true;
    }
    if (frameUrl && look.frame) {
      const s = look.frame.slice;
      style.borderImageSource = `url("${frameUrl}")`;
      style.borderImageSlice = `${s} fill`;
      style.borderImageWidth = `${s}px`;
      style.borderImageRepeat = "stretch";
      style.borderStyle = "solid";
      style.borderColor = look.border ?? "transparent";
      if (!look.border) style.borderWidth = `${Math.min(s, 16)}px`;
      hasAny = true;
    }
    return hasAny ? style : undefined;
  }, [look.background, look.border, look.corners, look.padding, look.frame, frameUrl]);

  const bodyStyle = useMemo<CSSProperties | undefined>(() => {
    const style: CSSProperties = {};
    let hasAny = false;
    if (look.text) {
      style.color = look.text;
      hasAny = true;
    }
    if (look.textSize !== undefined) {
      style.fontSize = `${look.textSize}px`;
      hasAny = true;
    }
    if (look.font) {
      const declared = fontAddon?.manifest.fonts.find(
        (f) => f.name === look.font || f.name.toLowerCase() === look.font?.toLowerCase(),
      );
      if (declared && fontAddon) {
        style.fontFamily = `"${scopedFontFamily(fontAddon.id, declared.name)}", serif`;
        hasAny = true;
      } else if (look.font in FONTS) {
        style.fontFamily = FONTS[look.font as ReadingFont].css;
        hasAny = true;
      }
    }
    return hasAny ? style : undefined;
  }, [look.text, look.textSize, look.font, fontAddon]);

  return {
    boxStyle,
    bodyStyle,
    align: look.align,
    width: look.width,
    showPortrait: look.showPortrait ?? true,
    showName: look.showName ?? true,
  };
}

/** Loads text marks from matching active addons when visible and not streaming. */
export function useMessageMarks({
  text,
  when,
  isStreaming,
  isVisible,
}: {
  text: string;
  when: WhenTarget;
  isStreaming: boolean;
  isVisible: boolean;
}): ResolvedMark[] {
  const ctx = useStoryDraw();
  const matching = useMemo(() => {
    if (!ctx) return [];
    const list: { addonId: string; markId: string }[] = [];
    for (const addon of ctx.activeAddons) {
      for (const mark of addon.marks) {
        if (matchesWhen(mark.when, when)) {
          list.push({ addonId: addon.id, markId: mark.id });
        }
      }
    }
    return list;
  }, [ctx, when]);

  const [marks, setMarks] = useState<ResolvedMark[]>([]);
  const [rev, setRev] = useState(0);
  const markedFor = useRef<readonly unknown[]>([]);

  useEngineEvent("addon", (event) => {
    if (event.kind === "refresh" && matching.some((m) => m.addonId === event.addonId)) {
      setRev((n) => n + 1);
    }
  });

  const chatId = ctx?.chatId;
  useEffect(() => {
    if (!chatId || !isVisible || isStreaming || !text || matching.length === 0) {
      if (matching.length === 0 || !text) setMarks([]);
      return;
    }
    const wanted = [chatId, matching, text, rev];
    if (wanted.every((value, index) => value === markedFor.current[index])) return;
    let alive = true;
    Promise.all(
      matching.map(async ({ addonId, markId }) => {
        try {
          const found = await ask("addons.marks", {
            addonId,
            markId,
            chatId,
            text,
          });
          return found.map((m) => ({ ...m, addonId, markId }));
        } catch {
          return [];
        }
      }),
    ).then((groups) => {
      if (!alive) return;
      markedFor.current = wanted;
      setMarks(groups.flat());
    });
    return () => {
      alive = false;
    };
  }, [chatId, matching, text, isVisible, isStreaming, rev]);

  return marks;
}
