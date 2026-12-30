import { beforeEach, expect, it, vi } from "vitest";

const { ask, heard } = vi.hoisted(() => ({
  ask: vi.fn(),
  heard: [] as ((turn: { stage: string; chatId: string }) => void)[],
}));
vi.mock("../src/lib/engine", () => ({
  ask,
  engine: { on: (_: string, hear: (typeof heard)[number]) => heard.push(hear) },
}));

const { deleteWithUndo, endUndo, readDeleted, watchDeleted } = await import(
  "../src/screens/story/undoDelete"
);

const one = { chatId: "a", messageId: "b" };
const failed = (code: string) => Object.assign(new Error(code), { code });

/** The app around it: one notice, and what a person presses. */
function setUp(yes = true) {
  const notice = { undo: () => {}, gone: () => {} };
  const feedback = {
    attempt: vi.fn(async (work: () => Promise<unknown>) =>
      work().then(
        () => true,
        () => false,
      ),
    ),
    confirm: vi.fn(async () => yes),
    toast: vi.fn(
      (_: string, options?: { action?: { onPress: () => void }; onGone?: () => void }) => {
        if (options?.action) notice.undo = options.action.onPress;
        if (options?.onGone) notice.gone = options.onGone;
        return () => options?.onGone?.();
      },
    ),
  };
  return { notice, feedback };
}

let stored: Map<string, string>;
const left = () => readDeleted(stored.get("inn.deleted") ?? null);

beforeEach(() => {
  stored = new Map();
  heard.length = 0;
  ask.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("reads which messages still have to go, and ignores what it can't read", () => {
  expect(readDeleted(JSON.stringify([one]))).toEqual([one]);
  expect(readDeleted(JSON.stringify([one, null, 3, { chatId: "a" }]))).toEqual([one]);
  for (const wrong of [null, "", "{", "{}", "7"]) expect(readDeleted(wrong)).toEqual([]);
});

it("deletes for good once the notice is gone", async () => {
  const { notice, feedback } = setUp();
  await deleteWithUndo(one, feedback);
  expect(ask).toHaveBeenLastCalledWith("messages.delete", { ...one, canUndo: true });
  notice.gone();
  await vi.waitFor(() => expect(left()).toEqual([]));
  expect(ask).toHaveBeenLastCalledWith("messages.delete", one);
});

it("puts a message back after the reply when Undo is pressed while one is written", async () => {
  const { notice, feedback } = setUp();
  watchDeleted();
  await deleteWithUndo(one, feedback);
  ask.mockRejectedValueOnce(failed("BUSY"));
  notice.undo();
  notice.gone();
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  expect(left()).toHaveLength(1);
  for (const hear of heard) hear({ stage: "ended", chatId: "a" });
  await vi.waitFor(() => expect(left()).toEqual([]));
  expect(ask).toHaveBeenLastCalledWith("messages.restore", one);
  expect(ask).not.toHaveBeenCalledWith("messages.delete", one);
});

it("keeps what couldn't be deleted for the next time, unless it is gone already", async () => {
  const { notice, feedback } = setUp();
  await deleteWithUndo(one, feedback);
  ask.mockRejectedValueOnce(failed("STORAGE"));
  notice.gone();
  await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
  expect(left()).toEqual([one]);
  ask.mockRejectedValueOnce(failed("NOT_FOUND"));
  watchDeleted();
  await vi.waitFor(() => expect(left()).toEqual([]));
});

it("ends Undo when the story goes on or is copied", async () => {
  const { feedback } = setUp();
  await deleteWithUndo(one, feedback);
  await endUndo("another");
  expect(left()).toEqual([one]);
  await endUndo("a");
  expect(left()).toEqual([]);
  expect(ask).toHaveBeenLastCalledWith("messages.delete", one);
});

it("asks and deletes at once where nothing can be written down", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {
      throw new Error("full");
    },
  });
  const no = setUp(false);
  await deleteWithUndo(one, no.feedback);
  expect(ask).not.toHaveBeenCalled();
  await deleteWithUndo(one, setUp().feedback);
  expect(ask).toHaveBeenCalledExactlyOnceWith("messages.delete", one);
});

it("puts back a message whose Undo is pressed while another one is deleted for good", async () => {
  const two = { chatId: "a", messageId: "c" };
  const first = setUp();
  const second = setUp();
  await deleteWithUndo(one, first.feedback);
  await deleteWithUndo(two, second.feedback);
  let finish = () => {};
  ask.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
  first.notice.gone();
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(3));
  second.notice.undo();
  finish();
  await vi.waitFor(() => expect(left()).toEqual([]));
  expect(ask).toHaveBeenCalledWith("messages.restore", two);
  expect(ask).not.toHaveBeenCalledWith("messages.delete", two);
});

it("offers no Undo when the story went on before the message was gone", async () => {
  const { feedback } = setUp();
  let finish = () => {};
  ask.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
  const deleting = deleteWithUndo(one, feedback);
  const ending = endUndo("a");
  finish();
  await Promise.all([deleting, ending]);
  expect(feedback.toast).not.toHaveBeenCalled();
  expect(left()).toEqual([]);
  expect(ask).toHaveBeenLastCalledWith("messages.delete", one);
});
