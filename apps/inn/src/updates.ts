import { isWebBuild } from "./platform";

function showUpdate(worker: ServiceWorker) {
  if (document.querySelector("[data-update-bar]")) return;
  const bar = document.createElement("div");
  bar.setAttribute("role", "status");
  bar.dataset.updateBar = "";
  bar.className =
    "fixed inset-x-4 bottom-4 mx-auto flex max-w-md items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-stone-900 px-4 py-3 text-sm text-stone-100";
  bar.textContent = "A new version is ready.";
  const reload = document.createElement("button");
  reload.type = "button";
  reload.className = "rounded-md bg-amber-500/20 px-3 py-1 text-amber-100";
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
