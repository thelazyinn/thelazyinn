import type { Settings } from "@thelazyinn/core";
import { createContext, useContext } from "react";
import { ask } from "./engine";

export const SettingsContext = createContext<Settings | undefined>(undefined);
/** Undefined until the app has opened. */
export const useSettings = (): Settings | undefined => useContext(SettingsContext);
export const saveSettings = (changes: Partial<Settings>): Promise<void> =>
  ask("settings.set", changes);
