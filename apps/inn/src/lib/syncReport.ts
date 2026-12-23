/**
 * The anonymous report about sync, at most once a day, until the person turns it off. It holds
 * numbers and fixed words, and no id, so two reports can't be told to come from the same device.
 */
import type { DeviceKind } from "@thelazyinn/core";

const CHOICE = "inn.syncReport";
const LAST = "inn.syncReportAt";
const DAY = 24 * 60 * 60 * 1000;
const MOST_DEVICES = 9;

type Facts = { storage: string; devices: number; changesToday: number };
export type SyncReport = {
  storage: string;
  devices: number;
  changes: string;
  version: string;
  app: DeviceKind["app"];
  system: DeviceKind["os"];
};

/** A range, because an exact number says more about a day than anyone needs to know. */
export function changesRange(count: number): string {
  if (count === 0) return "0";
  if (count <= 10) return "1-10";
  if (count <= 100) return "11-100";
  return count <= 1000 ? "101-1000" : "1000+";
}

export function makeReport(facts: Facts, version: string, kind: DeviceKind): SyncReport {
  return {
    storage: facts.storage,
    devices: Math.min(facts.devices, MOST_DEVICES),
    changes: changesRange(facts.changesToday),
    version,
    app: kind.app,
    system: kind.os,
  };
}

type Memory = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function isReporting(memory: Memory = localStorage): boolean {
  try {
    return memory.getItem(CHOICE) !== "off";
  } catch {
    return false;
  }
}

export function setReporting(isOn: boolean, memory: Memory = localStorage): void {
  try {
    if (isOn) memory.removeItem(CHOICE);
    else memory.setItem(CHOICE, "off");
  } catch {
    // The switch reads the choice back, so it shows when this wasn't saved.
  }
}

/** Whether today's report is still to be sent. Marks it as sent, so that a failure isn't repeated. */
export function takeTurn(now: number, memory: Memory = localStorage): boolean {
  if (!isReporting(memory)) return false;
  try {
    const last = Number(memory.getItem(LAST) ?? 0);
    if (last <= now && now - last < DAY) return false;
    memory.setItem(LAST, String(now));
    return true;
  } catch {
    return false;
  }
}
