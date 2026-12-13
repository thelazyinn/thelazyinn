import { isWebBuild } from "./platform";

function showUpdate(worker: ServiceWorker) {
  if (document.querySelector("[data-update-bar]")) return;
  const bar = document.createElement("div");
  bar.setAttribute("role", "status");
  bar.dataset.updateBar = "";
  bar.className =
    "fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-line bg-card px-4 py-3 text-sm text-text shadow-xl md:bottom-6";
  bar.textContent = "A new version is ready.";
  const reload = document.createElement("button");
  reload.type = "button";
  reload.className =
    "min-h-11 rounded-xl bg-primary px-4 font-medium text-on-primary hover:opacity-90 md:min-h-9";
  reload.textContent = "Reload";
  reload.addEventListener("click", () => worker.postMessage({ type: "SKIP_WAITING" }));
  bar.append(reload);
  document.body.append(bar);
}

/**
 * Only the browser version keeps its files for offline use. A new version waits until the user
 * presses Reload, so a reply that is arriving is never cut off by an update.
 */
export function registerServiceWorker(): void {
  if (!isWebBuild() || !("serviceWorker" in navigator) || import.meta.env.DEV) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) window.location.reload();
  });
  void navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((registration) => {
    if (registration.waiting && hadController) showUpdate(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) showUpdate(worker);
      });
    });
  });
}
