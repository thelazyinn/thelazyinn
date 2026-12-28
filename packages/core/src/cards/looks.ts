const OUTFIT = /^[ \t]*usually wears:[ \t]*/im;

/**
 * Looks hold what stays the same about someone, and after "Usually wears:" their usual outfit. It
 * is one text, so cards and older versions of the app keep all of it.
 */
export function splitLooks(looks: string): { features: string; outfit: string } {
  const at = OUTFIT.exec(looks);
  if (!at) return { features: looks.trim(), outfit: "" };
  return {
    features: looks.slice(0, at.index).trim(),
    outfit: looks.slice(at.index + at[0].length).trim(),
  };
}

export function joinLooks({ features, outfit }: { features: string; outfit: string }): string {
  return outfit.trim() ? `${features}\nUsually wears: ${outfit}`.trimStart() : features;
}

/** How a model is asked to write Looks. */
export const LOOKS_FORMAT =
  "what stays the same about how they look, in plain words: age, build, face, hair, eyes, skin and anything distinctive, at most 400 characters, no name and no clothes. Then, on a line of its own that starts with 'Usually wears:', their usual outfit in at most 200 characters, or no such line when nothing is known about it";
