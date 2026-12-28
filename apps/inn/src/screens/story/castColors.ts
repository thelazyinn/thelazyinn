import { CAST_COLORS, type CastColor, type CastMember } from "@thelazyinn/core";

type Person = Pick<CastMember, "id" | "kind" | "color">;

/** Only a story with two or more characters needs to tell them apart. */
export const isGroup = (cast: readonly Person[]): boolean =>
  cast.filter((member) => member.kind === "ai").length > 1;

/**
 * Each character's color in a group: the chosen one, or else their own in the order they joined.
 * Those who left count too, and only someone whose color was taken gets another, so changing the
 * cast recolors as few people as possible.
 */
export function castColors(cast: readonly Person[]): Map<string, CastColor> {
  const colors = new Map<string, CastColor>();
  if (!isGroup(cast)) return colors;
  const people = cast
    .filter((member) => member.kind === "ai")
    .toSorted((a, b) => (a.id < b.id ? -1 : 1));
  const used = new Set(people.flatMap((member) => member.color ?? []));
  const give = (id: string, color: CastColor) => {
    used.add(color);
    colors.set(id, color);
  };
  const waiting: { id: string; wanted: CastColor }[] = [];
  people.forEach(({ id, color }, rank) => {
    if (color === "none") return;
    if (color) {
      give(id, color);
      return;
    }
    const wanted = CAST_COLORS[rank % CAST_COLORS.length] as CastColor;
    if (used.has(wanted)) waiting.push({ id, wanted });
    else give(id, wanted);
  });
  for (const { id, wanted } of waiting) {
    give(id, CAST_COLORS.find((color) => !used.has(color)) ?? wanted);
  }
  return colors;
}
