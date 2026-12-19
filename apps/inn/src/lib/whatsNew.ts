import { type Release, releases } from "../../../site/src/data/releases";
import { isNewer } from "../screens/discover/registry";

/** Releases newer than the last one shown, up to this version. Without a record, just this one. */
export function releasesSince(seen: string | null, current: string): readonly Release[] {
  if (!seen) return releases.filter((release) => release.name === current);
  return releases.filter(
    (release) => isNewer(seen, release.name) && !isNewer(current, release.name),
  );
}
