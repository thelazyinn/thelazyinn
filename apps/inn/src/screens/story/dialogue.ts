/** The character that ends a quotation, by the character that starts it. */
const CLOSERS: Record<string, string> = {
  '"': '"',
  "“": "”",
  "«": "»",
  "「": "」",
  "『": "』",
};

/** The closing character the text is waiting for, or null outside a quotation. */
export type QuoteState = string | null;
export type Segment = { text: string; isDialogue: boolean };

/**
 * Cuts text into spoken dialogue and everything else. A quotation that is still open at the end
 * stays dialogue, and `open` carries it into the next piece, so unfinished text reads right.
 */
export function splitDialogue(
  text: string,
  open: QuoteState = null,
): { segments: Segment[]; open: QuoteState } {
  const segments: Segment[] = [];
  let buffer = "";
  let waiting = open;
  const flush = (isDialogue: boolean) => {
    if (buffer) segments.push({ text: buffer, isDialogue });
    buffer = "";
  };
  for (const char of text) {
    if (waiting === null) {
      const closer = CLOSERS[char];
      if (closer) {
        flush(false);
        waiting = closer;
      }
      buffer += char;
    } else {
      buffer += char;
      if (char === waiting) {
        flush(true);
        waiting = null;
      }
    }
  }
  flush(waiting !== null);
  return { segments, open: waiting };
}

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string };
};

const TEXT_BLOCKS = new Set(["paragraph", "heading", "tableCell"]);
const UNTOUCHED = new Set(["link", "linkReference", "code", "inlineCode", "html"]);

function markInline(node: MdNode, state: { open: QuoteState }): void {
  if (!node.children) return;
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && child.value) {
      const { segments, open } = splitDialogue(child.value, state.open);
      state.open = open;
      for (const segment of segments) {
        next.push({
          type: "text",
          value: segment.text,
          ...(segment.isDialogue && { data: { hName: "q" } }),
        });
      }
    } else {
      if (!UNTOUCHED.has(child.type)) markInline(child, state);
      next.push(child);
    }
  }
  node.children = next;
}

function markBlocks(node: MdNode): void {
  if (TEXT_BLOCKS.has(node.type)) markInline(node, { open: null });
  else for (const child of node.children ?? []) markBlocks(child);
}

/** A remark plugin: wraps spoken dialogue in `<q>`, which the story paints in the dialogue colour. */
export function remarkDialogue() {
  return (tree: MdNode) => markBlocks(tree);
}
