import type { MessagePart } from "@thelazyinn/core";

type ToolPart = Extract<MessagePart, { type: "tool_call" }>;

/** One piece of a reply, in the order it is drawn. `indexes` point into the message's parts. */
export type Segment = { kind: "words" | "activity" | "shown"; indexes: number[] };

export function segmentsOf(
  parts: readonly MessagePart[],
  options: { isShown: (part: ToolPart) => boolean; isThinkingHidden: boolean },
): Segment[] {
  const segments: Segment[] = [];
  const pictures: number[] = [];
  const hasDrawnText = parts.some((part) => part.type === "addon" && part.view);
  const add = (kind: Segment["kind"], index: number) => {
    const last = segments.at(-1);
    if (last?.kind === kind && kind !== "shown") last.indexes.push(index);
    else segments.push({ kind, indexes: [index] });
  };
  const addWords = (index: number) => {
    const last = segments.at(-1);
    const before = segments.at(-2);
    const isSilentGap =
      last?.kind === "activity" &&
      before?.kind === "words" &&
      last.indexes.every((i) => parts[i]?.type === "tool_call");
    if (isSilentGap) {
      segments.pop();
      const earlier = segments.at(-2);
      if (earlier?.kind === "activity") earlier.indexes.push(...last.indexes);
      else segments.splice(-1, 0, last);
    }
    add("words", index);
  };

  parts.forEach((part, index) => {
    switch (part.type) {
      case "text":
        if (part.text.trim() && !hasDrawnText) addWords(index);
        break;
      case "addon":
        if (part.view) addWords(index);
        break;
      case "image":
        pictures.push(index);
        break;
      case "thinking":
        if (!options.isThinkingHidden) add("activity", index);
        break;
      case "tool_call":
        if (!part.isHidden) add(options.isShown(part) ? "shown" : "activity", index);
        break;
    }
  });

  if (pictures.length > 0) {
    const words = segments.findLast((one) => one.kind === "words");
    if (words) words.indexes.push(...pictures);
    else segments.push({ kind: "words", indexes: pictures });
  }
  return segments;
}
