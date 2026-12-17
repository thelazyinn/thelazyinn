import type {
  PainterChoice,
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

type Provider = PictureProviders["writers"][number];

const nameOf = (provider: Provider): string =>
  provider.owner === "addon" ? `${provider.name} (${provider.addonName})` : provider.name;

/** Every writer, the app's and the addons'. One that was chosen but is gone stays visible. */
export function writerOptions(
  providers: PictureProviders,
  chosen?: string,
): { value: string; label: string }[] {
  const options = providers.writers.map((writer) => ({ value: writer.id, label: nameOf(writer) }));
  if (chosen && !options.some((option) => option.value === chosen)) {
    options.push({ value: chosen, label: "Not available (its add-on is off)" });
  }
  return options;
}

export const BUILTIN_PAINTER = "builtin";

/** One list for the painter: the app's own, then each add-on's. */
export function painterOptions(
  providers: PictureProviders,
  chosen: PainterChoice | null,
): { value: string; label: string }[] {
  const options = [{ value: BUILTIN_PAINTER, label: "Built-in (choose a connection)" }];
  for (const painter of providers.painters) {
    if (painter.owner === "addon") options.push({ value: painter.id, label: nameOf(painter) });
  }
  const current = chosen?.kind === "addon" ? painterValue(chosen) : null;
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: "Not available (its add-on is off)" });
  }
  return options;
}

/** The id an addon painter has in the provider list. */
export const painterValue = (choice: PainterChoice | null): string =>
  choice?.kind === "addon" ? `addon:${choice.addonId}:${choice.providerId}` : BUILTIN_PAINTER;

/** The setting that picks an addon painter from the list, or nothing for the built-in ones. */
export function addonPainter(providers: PictureProviders, value: string): PainterChoice | null {
  const found = providers.painters.find((painter) => painter.id === value);
  return found?.owner === "addon"
    ? { kind: "addon", addonId: found.addonId, providerId: found.providerId }
    : null;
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
