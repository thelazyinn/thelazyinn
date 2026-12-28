/** Letters that take a whole square, such as those of Japanese, Chinese and Korean, and emoji. */
const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u;

/**
 * How wide a script's column of names is: as wide as the longest name, so the speech starts close
 * to it. Longer names than the limit go on to a second line.
 */
export function scriptColumn(names: readonly string[]): string {
  const ems = names.map((name) =>
    [...name].reduce((sum, letter) => sum + (WIDE.test(letter) ? 1.05 : 0.62), 0),
  );
  const longest = Math.max(0, ...ems).toFixed(2);
  return `clamp(3rem, calc(var(--inn-text-size) * ${longest}), 8.5rem)`;
}
