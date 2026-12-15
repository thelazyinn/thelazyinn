/** Keeps addon `chatCss` inside `[data-addon-css]` via CSSOM parsing + `@scope`. */

const safeIdent = (value: string): string => value.replace(/[^a-zA-Z0-9_-]/g, "_");

export function scopedFontFamily(addonId: string, name: string): string {
  return `inn-f-${safeIdent(addonId)}--${safeIdent(name)}`;
}

const scopedKeyframesName = (addonId: string, name: string): string =>
  `inn-k-${safeIdent(addonId)}--${safeIdent(name)}`;

function quoteFamily(name: string): string {
  return `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function rewriteFontList(raw: string, fontNames: ReadonlyMap<string, string>): string {
  if (!fontNames.size) return raw;
  return raw
    .split(",")
    .map((part) => {
      const trimmed = part.trim();
      const unquoted = trimmed.replace(/^["']|["']$/g, "");
      const mapped = fontNames.get(unquoted) ?? fontNames.get(unquoted.toLowerCase());
      return mapped ? quoteFamily(mapped) : part;
    })
    .join(",");
}

function rewriteAnimation(raw: string, keyframes: ReadonlyMap<string, string>): string {
  if (!keyframes.size) return raw;
  return raw
    .split(",")
    .map((segment) =>
      segment.replace(/\b[a-zA-Z_][\w-]*\b/g, (token) => keyframes.get(token) ?? token),
    )
    .join(",");
}

function collectKeyframes(rules: CSSRuleList, addonId: string, map: Map<string, string>): void {
  for (const rule of [...rules]) {
    if (typeof CSSKeyframesRule !== "undefined" && rule instanceof CSSKeyframesRule) {
      map.set(rule.name, scopedKeyframesName(addonId, rule.name));
    } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
      collectKeyframes((rule as CSSGroupingRule).cssRules, addonId, map);
    }
  }
}

const DROPPED_AT_RULE = /^\s*@(?:import|font-face|property|charset|namespace)\b/i;

function serializeRules(
  rules: CSSRuleList,
  addonId: string,
  fontNames: ReadonlyMap<string, string>,
  keyframes: ReadonlyMap<string, string>,
  outKeyframes: string[],
  outScoped: string[],
): void {
  for (const rule of [...rules]) {
    const rawText = rule.cssText;
    if (DROPPED_AT_RULE.test(rawText)) continue;
    if (typeof CSSImportRule !== "undefined" && rule instanceof CSSImportRule) continue;
    if (typeof CSSFontFaceRule !== "undefined" && rule instanceof CSSFontFaceRule) continue;

    if (typeof CSSKeyframesRule !== "undefined" && rule instanceof CSSKeyframesRule) {
      const nextName = keyframes.get(rule.name) ?? scopedKeyframesName(addonId, rule.name);
      const body = [...rule.cssRules].map((r) => r.cssText).join("\n");
      outKeyframes.push(`@keyframes ${nextName} {\n${body}\n}`);
      continue;
    }

    if (typeof CSSStyleRule !== "undefined" && rule instanceof CSSStyleRule) {
      const copy = new CSSStyleSheet();
      try {
        copy.replaceSync(rawText);
      } catch {
        continue;
      }
      const cloned = copy.cssRules[0];
      if (!(cloned instanceof CSSStyleRule)) continue;
      if (fontNames.size && cloned.style.fontFamily) {
        cloned.style.fontFamily = rewriteFontList(cloned.style.fontFamily, fontNames);
      }
      if (keyframes.size) {
        if (cloned.style.animationName) {
          cloned.style.animationName = rewriteAnimation(cloned.style.animationName, keyframes);
        } else if (cloned.style.animation) {
          cloned.style.animation = rewriteAnimation(cloned.style.animation, keyframes);
        }
      }
      outScoped.push(cloned.cssText);
      continue;
    }

    if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
      const innerScoped: string[] = [];
      serializeRules(
        (rule as CSSGroupingRule).cssRules,
        addonId,
        fontNames,
        keyframes,
        outKeyframes,
        innerScoped,
      );
      if (innerScoped.length === 0) continue;
      const headerMatch = /^([^{]+)\{/.exec(rawText);
      if (!headerMatch) continue;
      outScoped.push(`${headerMatch[1]?.trim()} {\n${innerScoped.join("\n")}\n}`);
    }
  }
}

/**
 * Parses `rawCss` with `CSSStyleSheet.replaceSync`, drops `@import`/`@font-face`/`@property`,
 * prefixes manifest fonts and `@keyframes` with the addon id, and wraps everything in
 * `@scope ([data-addon-css])` so selectors and `position: fixed` cannot escape.
 */
export function sanitizeChatCss(
  addonId: string,
  rawCss: string,
  fontNames: readonly string[] = [],
): string {
  if (!rawCss.trim() || typeof CSSStyleSheet === "undefined") return "";
  const draft = new CSSStyleSheet();
  try {
    draft.replaceSync(rawCss);
  } catch {
    return "";
  }
  const fontMap = new Map<string, string>();
  for (const name of fontNames) {
    const scoped = scopedFontFamily(addonId, name);
    fontMap.set(name, scoped);
    fontMap.set(name.toLowerCase(), scoped);
  }
  const keyframes = new Map<string, string>();
  collectKeyframes(draft.cssRules, addonId, keyframes);

  const outKeyframes: string[] = [];
  const outScoped: string[] = [];
  serializeRules(draft.cssRules, addonId, fontMap, keyframes, outKeyframes, outScoped);

  const blocks: string[] = [...outKeyframes];
  if (outScoped.length > 0) {
    blocks.push(`@scope ([data-addon-css]) {\n${outScoped.join("\n")}\n}`);
  }
  const combined = blocks.join("\n");
  if (!combined) return "";

  const verify = new CSSStyleSheet();
  try {
    verify.replaceSync(combined);
  } catch {
    return "";
  }
  return combined;
}
