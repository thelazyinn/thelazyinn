import type { JsonObject, JsonValue, Picture } from "./types.js";

export type Tone = "accent" | "good" | "warning" | "danger";
export interface Choice {
  readonly value: string;
  readonly label: string;
}

export type Press = { action: string; value?: JsonValue };

/** Drawn by the app, so it matches the theme. Text is never HTML. */
export type View =
  | {
      type: "text";
      text: string;
      style?: "normal" | "muted" | "heading" | "small";
      onPress?: Press;
    }
  | { type: "markdown"; text: string }
  | { type: "icon"; icon: string; tone?: Tone; onPress?: Press }
  | { type: "badge"; text: string; icon?: string; tone?: Tone; onPress?: Press }
  | { type: "meter"; label: string; value: number; max: number; tone?: Tone }
  | { type: "progress"; text?: string /** Left out: it just spins. */; fraction?: number }
  | { type: "facts"; items: { label: string; value: string }[] }
  | {
      type: "picture";
      picture: Picture | { asset: string; alt: string };
      shape?: "natural" | "square" | "portrait" | "wide";
      onPress?: Press;
    }
  | { type: "gallery"; pictures: Picture[]; onPress?: Press }
  | {
      type: "button";
      label: string;
      icon?: string;
      look?: "normal" | "primary" | "quiet";
      tone?: Tone;
      onPress: Press;
    }
  | {
      type: "input";
      name: string;
      label: string;
      kind: "text" | "longText" | "number" | "slider" | "toggle" | "choice" | "file";
      value?: JsonValue;
      min?: number;
      max?: number;
      step?: number;
      choices?: { value: string; label: string }[];
    }
  | {
      type: "row" | "column" | "grid";
      gap?: "none" | "small" | "normal";
      children: View[];
      onPress?: Press;
    }
  | { type: "card"; title?: string; icon?: string; children: View[]; onPress?: Press }
  | { type: "fold"; title: string; summary?: string; isOpen?: boolean; children: View[] }
  | { type: "tabs"; tabs: { label: string; children: View[] }[] }
  | { type: "divider" }
  /** The app's own version of this part. Only inside `wrap`. */
  | { type: "original" }
  /** One of the addon's own drawings, placed here. */
  | { type: "frame"; frame: string; data?: JsonValue; height?: number };

export interface Action extends Press {
  /** What the inputs in the same view hold. */
  inputs: JsonObject;
}

export type Part =
  | "chat.background"
  | "chat.header"
  | "chat.belowHeader"
  | "chat.aboveBox"
  | "chat.box"
  | "message"
  | "message.name"
  | "message.portrait"
  | "message.body"
  | "message.picture"
  | "message.footer"
  | "message.actions"
  | "message.versions"
  | "reply.thinking"
  | "reply.waiting"
  | "reply.tool"
  | "reply.problem";

/** Plain data, so the app can decide without asking the addon about every message. */
export interface When {
  role?: "user" | "assistant" | "system";
  participantId?: string;
  characterId?: string;
  isLatest?: boolean;
  tool?: string;
  addonId?: string;
}

export interface Look {
  background?: string;
  text?: string;
  border?: string;
  corners?: number;
  padding?: number;
  /** A name from the manifest's `fonts`, or one of the app's reading fonts. */
  font?: string;
  textSize?: number;
  align?: "left" | "right" | "center";
  width?: "narrow" | "normal" | "full";
  showPortrait?: boolean;
  showName?: boolean;
  /** A stretchable frame picture from the package. */
  frame?: { asset: string; slice: number };
}

/** Places in the message's own text, counted as JavaScript strings are. */
export interface Mark {
  start: number;
  end: number;
  style?: { tone?: Tone; bold?: boolean; italic?: boolean; blur?: boolean };
  tip?: string;
  onPress?: Press;
}

export interface WindowOptions {
  as?: "floating" | "popup" | "side" | "full";
  title?: string;
  width?: number;
  height?: number;
  /** Comes back with the story if it was open. */
  remember?: boolean;
}

export type SettingsField =
  | {
      readonly kind: "text" | "longText";
      readonly name: string;
      readonly label: string;
      readonly help?: string;
      readonly value?: string;
    }
  | {
      readonly kind: "number";
      readonly name: string;
      readonly label: string;
      readonly help?: string;
      readonly value?: number;
      readonly min?: number;
      readonly max?: number;
    }
  | {
      readonly kind: "toggle";
      readonly name: string;
      readonly label: string;
      readonly help?: string;
      readonly value?: boolean;
    }
  | {
      readonly kind: "choice";
      readonly name: string;
      readonly label: string;
      readonly help?: string;
      readonly value?: string;
      readonly choices: readonly Choice[];
    }
  /** Typed by the user and kept by the app. The addon only learns that it is set. */
  | {
      readonly kind: "secret";
      readonly name: string;
      readonly label: string;
      readonly help?: string;
      readonly host: string;
    }
  /** An address the user types, such as a server at home. Needs `network`. */
  | {
      readonly kind: "server";
      readonly name: string;
      readonly label: string;
      readonly help?: string;
    };

/** `perStory` also shows the field in the story's Add-ons tab. Not for secrets and servers. */
export type Setting =
  | (Exclude<SettingsField, { kind: "secret" | "server" }> & { perStory?: boolean })
  | Extract<SettingsField, { kind: "secret" | "server" }>;
