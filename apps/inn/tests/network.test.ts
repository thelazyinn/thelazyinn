import { expect, it } from "vitest";
import { watchNetwork } from "../src/lib/network";

function watched() {
  const page = new EventTarget();
  const told: boolean[] = [];
  let due: (() => void) | undefined;
  const stop = watchNetwork(
    (isOnline) => told.push(isOnline),
    page,
    (run) => {
      due = run;
      return () => {
        due = undefined;
      };
    },
  );
  return {
    told,
    stop,
    send: (event: "online" | "offline") => page.dispatchEvent(new Event(event)),
    pass: () => {
      due?.();
      due = undefined;
    },
  };
}

it("says once that the internet is gone, and once that it is back", () => {
  const { told, send, pass } = watched();
  send("offline");
  send("offline");
  pass();
  send("online");
  send("online");
  expect(told).toEqual([false, true]);
});

it("says nothing about a short gap, or about a network when none was missing", () => {
  const { told, send, pass } = watched();
  send("online");
  send("offline");
  send("online");
  pass();
  expect(told).toEqual([]);
});

it("says nothing once it was stopped", () => {
  const { told, send, pass, stop } = watched();
  send("offline");
  stop();
  pass();
  send("online");
  expect(told).toEqual([]);
});
