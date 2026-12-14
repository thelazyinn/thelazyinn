import type { EngineError } from "@thelazyinn/core";
import { useEffect, useState } from "react";
import { ask, type RequestResult, toError } from "../../lib/engine";
import { useDebounced } from "./hooks";

export type Memory = RequestResult<"memory.measure">;

/** How full the AI's memory is. `key` says when to measure again; it waits for things to settle. */
export function useMemory(chatId: string, key: string, isPaused: boolean) {
  const [state, setState] = useState<{ memory?: Memory; error?: EngineError }>({});
  const later = useDebounced(key, 500);
  useEffect(() => {
    void later;
    if (isPaused) return;
    let isWanted = true;
    ask("memory.measure", { chatId }).then(
      (memory) => isWanted && setState({ memory }),
      (error) => isWanted && setState({ error: toError(error) }),
    );
    return () => {
      isWanted = false;
    };
  }, [chatId, isPaused, later]);
  return state;
}
