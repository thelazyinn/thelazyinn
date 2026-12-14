import type { ResolvedMark } from "../addons/AddonDraw";

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
  data?: { hName?: string; hProperties?: Record<string, string> };
};

const SKIP = new Set(["link", "linkReference", "code", "inlineCode", "html"]);

function walkMarks(node: MdNode, marks: readonly ResolvedMark[]): void {
  if (!node.children || SKIP.has(node.type)) return;
  const next: MdNode[] = [];
  for (const child of node.children) {
    const startOffset = child.position?.start?.offset;
    const endOffset = child.position?.end?.offset;
    if (
      child.type === "text" &&
      typeof child.value === "string" &&
      startOffset !== undefined &&
      endOffset !== undefined &&
      child.value.length > 0
    ) {
      const value = child.value;
      const lenDiff = endOffset - startOffset === value.length;
      const overlapping: { index: number; start: number; end: number }[] = [];
      for (let i = 0; i < marks.length; i += 1) {
        const mark = marks[i];
        if (!mark) continue;
        if (mark.end > startOffset && mark.start < endOffset) {
          overlapping.push({
            index: i,
            start: Math.max(startOffset, mark.start),
            end: Math.min(endOffset, mark.end),
          });
        }
      }
      if (overlapping.length === 0) {
        next.push(child);
        continue;
      }
      const boundaries = new Set<number>([startOffset, endOffset]);
      for (const m of overlapping) {
        boundaries.add(m.start);
        boundaries.add(m.end);
      }
      const pts = [...boundaries].sort((a, b) => a - b);
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i] as number;
        const b = pts[i + 1] as number;
        if (b <= a) continue;
        const relA = lenDiff
          ? a - startOffset
          : Math.round(((a - startOffset) / Math.max(1, endOffset - startOffset)) * value.length);
        const relB = lenDiff
          ? b - startOffset
          : Math.round(((b - startOffset) / Math.max(1, endOffset - startOffset)) * value.length);
        const slice = value.slice(relA, relB);
        if (!slice) continue;
        let hit: number | undefined;
        for (const m of overlapping) {
          if (m.start <= a && m.end >= b) hit = m.index;
        }
        const textNode: MdNode = {
          type: "text",
          value: slice,
          position: { start: { offset: a }, end: { offset: b } },
        };
        if (hit !== undefined) {
          next.push({
            type: "innMark",
            data: { hName: "inn-mark", hProperties: { "data-mark": String(hit) } },
            children: [textNode],
          });
        } else {
          next.push(textNode);
        }
      }
      continue;
    }
    walkMarks(child, marks);
    next.push(child);
  }
  node.children = next;
}

/** A remark plugin: splits text nodes at UTF-16 mark spans for colour, blur, tip, and tap actions. */
export function remarkMarks(marks: readonly ResolvedMark[]) {
  return (tree: MdNode) => {
    if (marks.length === 0) return;
    walkMarks(tree, marks);
  };
}
