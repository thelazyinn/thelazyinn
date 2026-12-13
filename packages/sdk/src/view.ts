import type { JsonValue } from "./types.js";

export type Tone = "accent" | "good" | "warning" | "danger";
export interface Choice {
  readonly value: string;
  readonly label: string;
}

/**
 * What the app draws for an addon, as data. At most 500 parts and 8 levels deep. Text is always
 * shown as plain text, never as HTML or links.
 */
export type View =
  | {
      readonly type: "text";
      readonly text: string;
      readonly style?: "normal" | "muted" | "heading";
    }
  | { readonly type: "badge"; readonly text: string; readonly tone?: Tone }
  | {
      readonly type: "meter";
      readonly label: string;
      readonly value: number;
      readonly max: number;
      readonly tone?: Tone;
    }
  | {
      readonly type: "facts";
      readonly items: readonly { readonly label: string; readonly value: string }[];
    }
  /** A picture from the addon's package, such as `assets/map.png`. */
  | { readonly type: "image"; readonly asset: string; readonly alt: string }
  | {
      readonly type: "button";
      readonly label: string;
      readonly action: string;
      readonly value?: JsonValue;
      readonly tone?: Tone;
    }
  | {
      readonly type: "input";
      readonly name: string;
      readonly label: string;
      /** A `file` hands over `{ name, data }`, with the bytes as base64, up to 10 MB. */
      readonly kind: "text" | "longText" | "number" | "toggle" | "choice" | "file";
      readonly value?: JsonValue;
      readonly choices?: readonly Choice[];
    }
  | {
      readonly type: "row" | "column" | "section";
      readonly title?: string;
      readonly children: readonly View[];
    };

export type ButtonPlace =
  | "message.menu"
  | "message.footer"
  | "composer.menu"
  | "composer.above"
  | "story.menu";
export type CardPlace = "message.footer" | "composer.above";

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
