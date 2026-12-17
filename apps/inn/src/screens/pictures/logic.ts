import type {
  PictureProviders,
  PictureRequest,
  PictureSize,
  Protocol,
  StoredPicture,
} from "@thelazyinn/core";

export const SIZES: readonly { value: PictureSize; label: string }[] = [
  { value: "square", label: "Square" },
  { value: "portrait", label: "Portrait" },
  { value: "landscape", label: "Landscape" },
];

export type Stage = "writing" | "painting" | "saving" | "done" | "failed";

const STAGE_TEXT: Record<Stage, string> = {
  writing: "Writing the picture description…",
  painting: "Painting…",
  saving: "Saving the picture…",
  done: "Done",
  failed: "Couldn't make the picture",
};

export const stageText = (stage: Stage): string => STAGE_TEXT[stage];

const PAINTER_PROTOCOLS: readonly Protocol[] = ["openai-completions", "google-generative-ai"];

/** Only these kinds of connection can paint. */
export const canPaint = (protocol: Protocol): boolean => PAINTER_PROTOCOLS.includes(protocol);

/** The connections that can be chosen as a painter, in their listed order. */
export const painterConnections = <T extends { protocol: Protocol }>(
  connections: readonly T[],
): T[] => connections.filter((connection) => canPaint(connection.protocol));

/** Writers the app itself offers. Addon ones can't be chosen from a screen yet. */
export function writerOptions(providers: PictureProviders): { value: string; label: string }[] {
  return providers.writers
    .filter((writer) => writer.owner === "app")
    .map((writer) => ({ value: writer.id, label: writer.name }));
}

/** Turns one reference picture on or off, keeping the others in their original order. */
export function setReference(
  request: PictureRequest,
  all: readonly { hash: string }[],
  hash: string,
  isOn: boolean,
): PictureRequest {
  const kept = new Set(request.references);
  if (isOn) kept.add(hash);
  else kept.delete(hash);
  return { ...request, references: all.map((one) => one.hash).filter((one) => kept.has(one)) };
}

/** Pictures grouped by the message they belong to, newest last. */
export function groupByMessage(pictures: readonly StoredPicture[]): Map<string, StoredPicture[]> {
  const groups = new Map<string, StoredPicture[]>();
  for (const picture of [...pictures].sort((a, b) => a.createdAt - b.createdAt)) {
    if (!picture.messageId) continue;
    groups.set(picture.messageId, [...(groups.get(picture.messageId) ?? []), picture]);
  }
  return groups;
}
