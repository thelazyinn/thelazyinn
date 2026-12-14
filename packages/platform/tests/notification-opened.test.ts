import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopApi } from "../src/electron/api.js";
import { createDesktopPlatform } from "../src/electron/bridge.js";
import { createWebPlatform } from "../src/web/index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("notification opened", () => {
  it("desktop passes each story from the main process to every listener until removed", () => {
    let push: (chatId: string) => void = () => {};
    let subscriptions = 0;
    const api: DesktopApi = {
      invoke: async () => undefined,
      onFetchEvent: () => {},
      onDbClosed: () => {},
      onNotificationOpened(listener) {
        subscriptions += 1;
        push = listener;
      },
    };
    const app = createDesktopPlatform(api);
    const a: string[] = [];
    const b: string[] = [];
    const stopA = app.onNotificationOpened((id) => a.push(id));
    app.onNotificationOpened((id) => b.push(id));
    push("one");
    stopA();
    push("two");
    expect(a).toEqual(["one"]);
    expect(b).toEqual(["one", "two"]);
    expect(subscriptions).toBe(1);
  });

  it("web focuses the window and reports the story when the notification is clicked", async () => {
    const made: { onclick?: () => void; close: () => void }[] = [];
    class FakeNotification {
      static permission = "granted";
      onclick?: () => void;
      close = vi.fn();
      constructor() {
        made.push(this);
      }
    }
    const focus = vi.fn();
    vi.stubGlobal("Notification", FakeNotification);
    vi.stubGlobal("window", { focus });
    const app = createWebPlatform({ createDbWorker: () => ({}) as Worker });
    const opened: string[] = [];
    app.onNotificationOpened((id) => opened.push(id));
    await app.notify({ title: "Ready", chatId: "chat-9" });
    await app.notify({ title: "No story" });
    made[0]?.onclick?.();
    made[1]?.onclick?.();
    expect(opened).toEqual(["chat-9"]);
    expect(focus).toHaveBeenCalledTimes(2);
  });
});
