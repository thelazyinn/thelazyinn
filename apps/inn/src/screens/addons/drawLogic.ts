import type { Part, When } from "@thelazyinn/sdk";

export type WhenTarget = {
  role?: "user" | "assistant" | "system";
  participantId?: string | null;
  characterId?: string | null;
  isLatest?: boolean;
  tool?: string;
  addonId?: string | null;
};

export function matchesWhen(when: When | undefined, target?: WhenTarget): boolean {
  if (!when) return true;
  if (!target) return false;
  if (when.role !== undefined && target.role !== when.role) return false;
  if (when.participantId !== undefined && target.participantId !== when.participantId) return false;
  if (when.characterId !== undefined && target.characterId !== when.characterId) return false;
  if (when.isLatest !== undefined && Boolean(target.isLatest) !== when.isLatest) return false;
  if (when.tool !== undefined && target.tool !== when.tool) return false;
  if (when.addonId !== undefined && target.addonId !== when.addonId) return false;
  return true;
}

export type MinimalPartRule = {
  id: string;
  part: Part;
  how: "before" | "after" | "wrap" | "replace" | "hide";
  when?: When;
};

export type MinimalAddonForParts<TAddon extends { parts: readonly MinimalPartRule[] }> = TAddon;

export function classifyParts<TAddon extends { parts: readonly MinimalPartRule[] }>(
  activeAddons: readonly TAddon[],
  part: Part,
  when?: WhenTarget,
  allowHide = true,
) {
  type Matched = { addon: TAddon; rule: MinimalPartRule };
  const matches: Matched[] = [];
  for (const addon of activeAddons) {
    for (const rule of addon.parts) {
      if (rule.part === part && matchesWhen(rule.when, when)) {
        matches.push({ addon, rule });
      }
    }
  }

  let winner: Matched | undefined;
  for (const item of matches) {
    if (item.rule.how === "hide" || item.rule.how === "replace") {
      winner = item;
    }
  }
  const isHidden = allowHide && winner?.rule.how === "hide";
  const replacedBy = winner?.rule.how === "replace" ? winner : undefined;
  const wrappers = matches.filter((m) => m.rule.how === "wrap");
  const before = matches.filter((m) => m.rule.how === "before");
  const after = matches.filter((m) => m.rule.how === "after");
  return { isHidden, replacedBy, wrappers, before, after };
}
