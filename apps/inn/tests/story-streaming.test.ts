import type { StoredMessage } from "@thelazyinn/core";
import { describe, expect, it } from "vitest";
import { applyDraftPiece, applyReplyPiece } from "../src/screens/story/streaming";

const message = (id: string, parts: StoredMessage["parts"]): StoredMessage => ({
  id,
  parentMessageId: null,
  participantId: null,
  role: "assistant",
  status: "streaming",
  parts,
  error: null,
  connectionId: null,
  modelId: null,
  createdAt: 0,
  updatedAt: 0,
  versionIndex: 0,
  versionCount: 1,
  versionIds: [id],
});

const piece = (start: number, text: string, extra = {}) => ({
  messageId: "a",
  part: 0,
  kind: "text" as const,
  start,
  piece: text,
  ...extra,
});

describe("applyReplyPiece", () => {
  it("adds nothing to a reply that is finished, even when the piece is longer", () => {
    const list = [
      { ...message("a", [{ type: "text", text: "Hello." }]), status: "complete" as const },
    ];
    const late = applyReplyPiece(list, piece(0, "Mara: [warm] Hello."));
    expect(late).toEqual({ messages: list, result: "finished" });
  });

  it("creates the first part and then appends, changing only that message", () => {
    const other = message("b", [{ type: "text", text: "x" }]);
    const list = [other, message("a", [])];
    const first = applyReplyPiece(list, piece(0, "Hel"));
    expect(first.result).toBe("applied");
    expect(first.messages[0]).toBe(other);
    const second = applyReplyPiece(first.messages, piece(3, "lo"));
    expect(second.messages[1]?.parts).toEqual([{ type: "text", text: "Hello" }]);
    expect(first.messages[1]?.parts).toEqual([{ type: "text", text: "Hel" }]);
  });

  it("asks for a reload when a piece does not fit", () => {
    const list = [message("a", [{ type: "text", text: "Hel" }])];
    expect(applyReplyPiece(list, piece(5, "x")).result).toBe("gap");
    expect(applyReplyPiece(list, piece(0, "x", { part: 3 })).result).toBe("gap");
    expect(applyReplyPiece(list, piece(0, "x", { kind: "thinking" })).result).toBe("gap");
  });

  it("ignores text it already has and takes only the new end of an overlap", () => {
    const list = [message("a", [{ type: "text", text: "Hello" }])];
    expect(applyReplyPiece(list, piece(0, "Hel")).result).toBe("stale");
    const overlap = applyReplyPiece(list, piece(3, "lo there"));
    expect(overlap.messages[0]?.parts).toEqual([{ type: "text", text: "Hello there" }]);
  });

  it("reports a message it doesn't have", () => {
    expect(applyReplyPiece([], piece(0, "x")).result).toBe("missing");
  });

  it("adds thinking and whole tool parts", () => {
    let list = [message("a", [])];
    list = applyReplyPiece(list, piece(0, "hm", { kind: "thinking" })).messages;
    const tool = { type: "tool_call", id: "t", tool: "roll", arguments: {}, status: "pending" };
    list = applyReplyPiece(
      list,
      piece(0, JSON.stringify(tool), { kind: "tool", part: 1 }),
    ).messages;
    const done = { ...tool, status: "done", result: { text: "4" } };
    list = applyReplyPiece(
      list,
      piece(0, JSON.stringify(done), { kind: "tool", part: 1 }),
    ).messages;
    expect(list[0]?.parts).toEqual([{ type: "thinking", text: "hm" }, done]);
    expect(applyReplyPiece(list, piece(0, "{", { kind: "tool", part: 1 })).result).toBe("gap");
  });

  it("replaces text when change.liveText alters earlier characters", () => {
    const list = [message("a", [{ type: "text", text: "Hello--" }])];
    const next = applyReplyPiece(list, piece(0, "Hello—", { replace: true }));
    expect(next.result).toBe("applied");
    expect(next.messages[0]?.parts).toEqual([{ type: "text", text: "Hello—" }]);
  });
});

describe("applyDraftPiece", () => {
  it("appends, skips and detects gaps", () => {
    expect(applyDraftPiece("", 0, "Hi")).toEqual({ text: "Hi", result: "applied" });
    expect(applyDraftPiece("Hi", 2, " you")).toEqual({ text: "Hi you", result: "applied" });
    expect(applyDraftPiece("Hi you", 0, "Hi")).toEqual({ text: "Hi you", result: "stale" });
    expect(applyDraftPiece("Hi", 5, "x").result).toBe("gap");
  });
});
