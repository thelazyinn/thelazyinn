import { Popover } from "@base-ui/react/popover";
import type { Action } from "@thelazyinn/sdk";
import { LayoutGrid } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ask, type RequestResult, toError, useEngineEvent } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { Glass } from "../../ui/glass";
import { useStoryDraw } from "./AddonDraw";
import { AddonView } from "./AddonView";
import { AddonIcon } from "./addonIcon";
import { useStoryWindows } from "./windowSlots";

export type Shown = {
  key: string;
  addonId: string;
  addonName: string;
  partId: string;
  title: string;
  icon: string | undefined;
} & ({ view: NonNullable<RequestResult<"addons.part">> } | { problem: string });

export function useGlances(): { chatId: string | null; shown: Shown[]; reload: () => void } {
  const ctx = useStoryDraw();
  const chatId = ctx?.chatId ?? null;
  const addons = ctx?.activeAddons;
  const [shown, setShown] = useState<Shown[]>([]);
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    run.current += 1;
    const mine = run.current;
    if (!chatId || !addons) return setShown([]);
    const all = await Promise.all(
      addons.flatMap((addon) =>
        addon.glances.map(async (glance): Promise<Shown | null> => {
          const base = {
            key: `${addon.id}:${glance.id}`,
            addonId: addon.id,
            addonName: addon.name,
            partId: glance.id,
            title: glance.title,
            icon: glance.icon,
          };
          try {
            const view = await ask("addons.part", { addonId: addon.id, partId: glance.id, chatId });
            return view ? { ...base, view } : null;
          } catch (error) {
            return { ...base, problem: describeError(toError(error)).help };
          }
        }),
      ),
    );
    if (mine === run.current) setShown(all.filter((one) => one !== null));
  }, [chatId, addons]);

  const later = useCallback(() => {
    if (!isMounted.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 120);
  }, [load]);

  useEffect(() => {
    void load();
    return () => {
      run.current += 1;
      clearTimeout(timer.current);
    };
  }, [load]);
  useEngineEvent("addon", (event) => {
    if (event.kind === "refresh" && addons?.some((a) => a.id === event.addonId)) later();
  });
  useEngineEvent("changed", ({ what, ids }) => {
    if (what === "messages" && chatId && ids.includes(chatId)) later();
  });

  return { chatId, shown, reload: later };
}

/** One button for everything the story's addons offer a quick look at. */
export function Glance({ className }: { className?: string }) {
  const { chatId, shown: all, reload } = useGlances();
  const windows = useStoryWindows();
  // An open window of the addon shows the same and more.
  const shown = all.filter((one) => windows.every((win) => win.addonId !== one.addonId));
  const [isOpen, setOpen] = useState(false);
  const first = shown[0];
  const isEmpty = !first;
  useEffect(() => {
    if (isEmpty) setOpen(false);
  }, [isEmpty]);
  if (!chatId || !first) return null;
  const only = shown.length === 1 ? first : null;

  return (
    <div className={className}>
      <Popover.Root open={isOpen} onOpenChange={setOpen}>
        <Popover.Trigger className="inline-flex h-8 items-center gap-1.5 rounded-button border border-hairline bg-card px-2.5 font-sans text-xs font-medium text-text shadow-[var(--shadow-float)] transition-[background-color,transform] duration-150 hover:bg-accent active:scale-95 data-[popup-open]:bg-accent [&_svg]:size-3.5">
          {only ? only.icon && <AddonIcon icon={only.icon} /> : <LayoutGrid aria-hidden />}
          {only ? only.title : "Glance"}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            side="top"
            align="end"
            sideOffset={6}
            collisionPadding={8}
            className="z-50"
          >
            <Popover.Popup
              render={
                <Glass
                  isPanel
                  plain="border border-hairline bg-card shadow-[var(--shadow-float)]"
                />
              }
              className="inn-popover inn-glance-popup w-[14rem] max-w-(--available-width) rounded-card font-sans text-xs outline-none"
            >
              <div className="inn-glance max-h-[min(var(--available-height),20rem)] divide-y divide-hairline overflow-y-auto rounded-card px-2.5 touch:px-4 touch:py-1">
                {shown.map((one) => (
                  <section key={one.key} className="py-2">
                    <h3 className="mb-1 text-tiny font-medium text-muted" title={one.addonName}>
                      {only ? one.addonName : `${one.title} · ${one.addonName}`}
                    </h3>
                    {"problem" in one ? (
                      <p className="text-muted">{one.problem}</p>
                    ) : (
                      <AddonView
                        addonId={one.addonId}
                        messageId={null}
                        view={one.view}
                        onAction={async (action: Action) => {
                          setOpen(false);
                          await ask("addons.partAction", {
                            addonId: one.addonId,
                            partId: one.partId,
                            chatId,
                            action,
                          });
                          reload();
                        }}
                      />
                    )}
                  </section>
                ))}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
