/** Switching from Wi-Fi to mobile data loses the internet for a moment, which is no news. */
const OFFLINE_AFTER = 3_000;

type Page = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/**
 * Says once that the internet is gone and once that it is back. On Android the bridge sends these
 * events, because the page's own don't come while a VPN is on. Returns how to stop.
 */
export function watchNetwork(
  tell: (isOnline: boolean) => void,
  page: Page = window,
  setTimer: (run: () => void, ms: number) => () => void = (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
): () => void {
  let isToldOffline = false;
  let cancel: (() => void) | undefined;
  const offline = () => {
    if (isToldOffline || cancel) return;
    cancel = setTimer(() => {
      cancel = undefined;
      isToldOffline = true;
      tell(false);
    }, OFFLINE_AFTER);
  };
  const online = () => {
    cancel?.();
    cancel = undefined;
    if (!isToldOffline) return;
    isToldOffline = false;
    tell(true);
  };
  page.addEventListener("offline", offline);
  page.addEventListener("online", online);
  return () => {
    cancel?.();
    page.removeEventListener("offline", offline);
    page.removeEventListener("online", online);
  };
}
