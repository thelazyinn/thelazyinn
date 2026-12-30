import { EngineError, type EngineErrorCode, type EngineErrorData } from "@thelazyinn/core";
import { SoundLostError } from "./phoneSpeakers";

export type ErrorAction =
  | "connections"
  | "chooseModel"
  | "memory"
  | "cast"
  | "backup"
  | "unlock"
  | "sync"
  | "addons"
  | "retry"
  | "continue";
export type ErrorText = {
  title: string;
  help: string;
  /** What the user can do about it, for a button beside the message. */
  action?: ErrorAction;
  /** The AI service's own words. Show them small, as plain text. */
  service?: string;
};

const TEXT: Record<EngineErrorCode, Omit<ErrorText, "service">> = {
  NO_MODEL: {
    title: "No AI chosen yet",
    help: "Choose which AI model writes your stories.",
    action: "chooseModel",
  },
  NOTHING_TO_READ: {
    title: "Nothing to read aloud",
    help: "This message has nothing for the voice to say. If only dialogue is read, nobody speaks in it.",
  },
  SCRIPT_FAILED: {
    title: "The performance couldn't be prepared",
    help: "The model that writes the script didn't manage this message. Read it simply, or choose another model for scripts.",
    action: "chooseModel",
  },
  KEY_MISSING: {
    title: "This connection needs its key",
    help: "Enter the key again. Keys are never part of a backup.",
    action: "connections",
  },
  KEY_REFUSED: {
    title: "The AI service refused the key",
    help: "Check that the key is complete and still active.",
    action: "connections",
  },
  KEY_NOT_ALLOWED: {
    title: "The key is missing a permission",
    help: "The service knows this key, but its account isn't allowed to do this. Give it the permission at the service, then try again. New permissions can take a few minutes.",
    action: "connections",
  },
  NO_CREDIT: {
    title: "The AI service says you're out of credit",
    help: "Add credit at the service, or choose another connection.",
    action: "connections",
  },
  CREDIT_IN_USE: {
    title: "Your credit is busy with other requests",
    help: "You aren't out of credit. The service sets some aside for each running request, so wait a moment and try again. More credit raises how much can run at once.",
    action: "retry",
  },
  SPENDING_LIMIT: {
    title: "A spending limit is reached",
    help: "You may still have credit. Raise the limit of this key or its workspace at the service, or wait until it resets.",
    action: "connections",
  },
  RATE_LIMITED: {
    title: "Too many requests",
    help: "The AI service wants a short break. Try again in a minute.",
    action: "retry",
  },
  DAILY_LIMIT: {
    title: "Today's limit for this model is used up",
    help: "The service allows only so many requests a day with it. Choose another model or connection for now, or go on tomorrow.",
    action: "chooseModel",
  },
  PROVIDER_ERROR: {
    title: "The AI service had a problem",
    help: "It may pass by itself. Try again, or choose another model.",
    action: "retry",
  },
  MODEL_NOT_FOUND: {
    title: "This model isn't available",
    help: "The service may have removed it. Choose another model.",
    action: "chooseModel",
  },
  OFFLINE_OR_BLOCKED: {
    title: "Couldn't reach the AI service",
    help: "Check your internet and the address. In a browser, some services and home servers refuse requests; the desktop app can reach them.",
    action: "retry",
  },
  INSECURE_ADDRESS: {
    title: "This address isn't safe",
    help: "Plain http works only for this device and your home network. Use https.",
    action: "connections",
  },
  REDIRECT_BLOCKED: {
    title: "The service pointed to another address",
    help: "Your key is never sent on to another place. Check the connection's address.",
    action: "connections",
  },
  REFUSED: {
    title: "The AI service declined to write this",
    help: "Change the message, or use another model.",
    action: "retry",
  },
  EMPTY_REPLY: {
    title: "The AI sent back nothing",
    help: "Try again, or choose another model.",
    action: "retry",
  },
  CUT_OFF: {
    title: "The reply reached its length limit",
    help: "Continue it, or allow longer replies in the story's settings.",
    action: "continue",
  },
  NOT_READY: {
    title: "This isn't ready yet",
    help: "This part of the app is still being built.",
  },
  NOT_SUPPORTED: {
    title: "This can't be used here",
    help: "Choose a different connection or model for pictures.",
    action: "connections",
  },
  PICTURE_WRITER_FAILED: {
    title: "The picture description didn't come out right",
    help: "Try again, or write the description yourself.",
    action: "retry",
  },
  BAD_ANSWER: {
    title: "The AI's answer couldn't be used",
    help: "Nothing was changed. Try again, or choose another model.",
    action: "retry",
  },
  NO_PICTURES: {
    title: "This model can't see pictures",
    help: "Choose a model that can, or leave the pictures out.",
    action: "chooseModel",
  },
  STORY_TOO_LARGE: {
    title: "The story no longer fits in the AI's memory",
    help: "Raise the limit, use a model with more memory, or leave out the oldest messages.",
    action: "memory",
  },
  MEMORY_ASKS: {
    title: "The story is too long to send whole",
    help: "The app can remember its oldest part for you. Open its memory to see the cost and choose a model.",
    action: "memory",
  },
  FIXED_PARTS_TOO_LARGE: {
    title: "Characters and notes alone fill the AI's memory",
    help: "Raise the limit, use a model with more memory, or shorten the characters and notes.",
    action: "memory",
  },
  BUSY: {
    title: "A reply is still being written",
    help: "Wait for it to finish, or stop it first.",
  },
  NOT_FOUND: { title: "That doesn't exist any more", help: "It may have been deleted." },
  CHARACTER_MISSING: {
    title: "A character in this story was deleted",
    help: "Choose who takes their place. Earlier messages stay as they are.",
    action: "cast",
  },
  STORAGE_FULL: {
    title: "This device is out of space",
    help: "Free some space, then try again. Nothing already saved is lost.",
    action: "retry",
  },
  STORAGE_UNAVAILABLE: {
    title: "The app can't save here",
    help: "Private windows often block saving. Open the inn in a normal window.",
  },
  DATABASE_ERROR: {
    title: "Saving went wrong",
    help: "Close the app and open it again. If it keeps happening, restore a backup.",
    action: "backup",
  },
  IN_USE: { title: "The inn is open in another window", help: "Use it there, or move it here." },
  INVALID: { title: "That didn't work", help: "" },
  INVALID_FILE: { title: "This file can't be used", help: "" },
  TOO_NEW: {
    title: "This was made with a newer version",
    help: "Update the app, then try again.",
  },
  DAMAGED_BACKUP: {
    title: "This backup is damaged",
    help: "Nothing was changed. Try another backup file.",
  },
  ALREADY_IMPORTED: { title: "You already have this one", help: "Keep both, or replace it." },
  VAULT_LOCKED: {
    title: "Your keys are locked",
    help: "Enter your passphrase to use them.",
    action: "unlock",
  },
  WRONG_PASSPHRASE: { title: "That passphrase isn't right", help: "Try again." },
  ADDON_FAILED: {
    title: "An addon had a problem",
    help: "Your story is fine.",
    action: "addons",
  },
  ADDON_NOT_APPROVED: {
    title: "This addon needs your approval",
    help: "Read what it may do, then decide.",
    action: "addons",
  },
  ADDON_CANCELLED: { title: "An addon stopped this reply", help: "", action: "addons" },
  INTERNAL: { title: "Something went wrong", help: "" },
};

/** Why a key is missing when sync is on, by what the engine found. */
const KEY_SYNC: Record<string, Pick<ErrorText, "help" | "action">> = {
  off: {
    help: "Key sync is off, so keys stay on the device they were typed on. Turn it on under Settings, Backup and sync, or enter the key here.",
    action: "sync",
  },
  waiting: {
    help: "Key sync is on, but this key hasn't arrived from your other device. Open The Lazy Inn there, then try again. Or enter the key here.",
    action: "sync",
  },
  unreachable: {
    help: "Your sync storage couldn't be reached, so the key couldn't be fetched. Check Settings, Backup and sync, or enter the key here.",
    action: "sync",
  },
  local: {
    help: "This service is on this device or your own network, so its key is never synced. Enter it on this device.",
    action: "connections",
  },
};

/** The message itself says more than a general text for these. */
const OWN_WORDS = new Set<EngineErrorCode>([
  "INVALID",
  "INVALID_FILE",
  "ADDON_CANCELLED",
  "INTERNAL",
]);

/** Plain words for any error, whether thrown or saved with a message. */
export function describeError(error: unknown): ErrorText {
  if (error instanceof SoundLostError) {
    return {
      title: "The sound stopped",
      help: "The phone took the sound away from the app, perhaps for a call or another app. Try again.",
      action: "retry",
    };
  }
  const data =
    typeof error === "object" && error !== null && "code" in error
      ? (error as EngineErrorData)
      : undefined;
  const known = data ? TEXT[data.code] : undefined;
  const said = error instanceof Error ? error.message : "";
  if (!known || !data) return { ...TEXT.INTERNAL, help: said };
  const keyWords =
    data.code === "KEY_MISSING" ? KEY_SYNC[String(data.details?.keySync)] : undefined;
  if (keyWords) return { ...known, ...keyWords };
  const help = known.help || (error instanceof EngineError && OWN_WORDS.has(data.code) ? said : "");
  return { ...known, help, ...(data.providerMessage && { service: data.providerMessage }) };
}
