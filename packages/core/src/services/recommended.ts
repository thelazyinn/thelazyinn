import type { Ability } from "./types.js";

type Tip = { id: string; why: string };

/**
 * Good first choices for each service and job. Only models that we tried in the app ourselves, with
 * the service's own names, at most three for a job. One the service no longer lists isn't shown.
 */
const TIPS: Record<string, Partial<Record<Ability, readonly Tip[]>>> = {
  openrouter: {
    text: [{ id: "google/gemini-helium", why: "Quick, and follows a story well" }],
    decisions: [{ id: "typesafe/jev-1.16", why: "Quick and very cheap" }],
    speech: [
      { id: "google/gemini-3.8-flash-lite-tts", why: "Expressive, and takes directions" },
      { id: "elevenlabs/eleven-v4-turbo", why: "Starts speaking within a second" },
    ],
    dictation: [
      { id: "mistralai/voxtral-mini-transcribe-3-1", why: "Learns the names in your story" },
      { id: "cohere/transcribe-2-nano", why: "Quickest and cheapest" },
    ],
  },
  nanogpt: {
    text: [
      { id: "google/gemini-4-helium", why: "Quick, and follows a story well" },
      {
        id: "arnict/deepseek-v4.1-flash-1214-uncensored",
        why: "Quick and cheap, for small jobs too",
      },
    ],
    pictures: [
      { id: "blackforestlabs/flux-3/klein/text-to-image", why: "Paints in about two seconds" },
    ],
  },
  google: {
    text: [{ id: "gemini-4-helium", why: "Quick, and follows a story well" }],
    speech: [
      {
        id: "gemini-3.8-flash-lite-tts",
        why: "Expressive, but Google may allow only 100 requests a day",
      },
    ],
  },
  "google-vertex": {
    text: [{ id: "gemini-helium", why: "Quick, and follows a story well" }],
    speech: [{ id: "gemini-3.8-flash-lite-tts", why: "Expressive, and takes directions" }],
  },
};

/** Why each model is recommended for a job, by its name, best first. */
export const recommendedFor = (service: string, ability: Ability): readonly Tip[] =>
  TIPS[service]?.[ability] ?? [];
