import type { RefCallback, RefObject } from "react";

/**
 * Keeps hold of the newest element. The one before fades out for a while after the next has come,
 * and must not take the hold with it when it goes.
 */
export const holdNewest =
  <T>(holder: RefObject<T | null>): RefCallback<T> =>
  (element) => {
    if (element) holder.current = element;
    return () => {
      if (holder.current === element) holder.current = null;
    };
  };
