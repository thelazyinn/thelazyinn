import { useEffect, useRef, useState } from "react";

export function useDebounced<T>(value: T, wait: number): T {
  const [later, setLater] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setLater(value), wait);
    return () => clearTimeout(timer);
  }, [value, wait]);
  return later;
}

/** Keeps showing the last answer while the next one loads. */
export function useLatest<T>(value: T | undefined): T | undefined {
  const kept = useRef<T>(undefined);
  if (value !== undefined) kept.current = value;
  return kept.current;
}
