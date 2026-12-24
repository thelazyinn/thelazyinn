import type { Ability } from "@thelazyinn/core";

/** What an ability is called in a list. */
export const ABILITY_LABELS: Record<Ability, string> = {
  text: "Stories",
  pictures: "Pictures",
  speech: "Voices",
  dictation: "Dictation",
  decisions: "Quick choices",
};

export const abilityWords = (can: readonly Ability[]): string =>
  can.map((ability) => ABILITY_LABELS[ability]).join(", ");

/** Services with every word typed in their name, and the wanted ability when one is chosen. */
export function findServices<T extends { name: string; can: readonly Ability[] }>(
  services: readonly T[],
  query: string,
  ability: Ability | null,
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return services.filter(
    (row) =>
      (!ability || row.can.includes(ability)) &&
      words.every((word) => row.name.toLowerCase().includes(word)),
  );
}
