import type { CharacterForm } from "./logic";

export type PendingCharacter = {
  form: CharacterForm;
  pictures: string[];
  setting: string;
};

let pending: PendingCharacter | undefined;

export function setPending(value: PendingCharacter): void {
  pending = value;
}

export function takePending(): PendingCharacter | undefined {
  const value = pending;
  pending = undefined;
  return value;
}
