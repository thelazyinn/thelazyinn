import type { PictureRequest, StoredPicture } from "@thelazyinn/core";
import { setReference } from "./logic";

/** How long the description shows before painting starts on its own. */
export const COUNTDOWN_MS = 5000;

type Draft = { request: PictureRequest; references: { hash: string; name: string }[] };

/** A picture being made for one message, shown in the story where the picture will go. */
export type Job = {
  chatId: string;
  messageId: string;
  /** Pictures the working animation is made from. */
  faces: string[];
  draft?: Draft;
  error?: unknown;
} & (
  | { phase: "writing" | "painting" | "paused" }
  | { phase: "waiting"; paintAt: number }
  | { phase: "failed"; failedWhile: "writing" | "painting" }
  | { phase: "revealing"; picture: StoredPicture }
);

type Deps = {
  draft: (input: { chatId: string; messageId: string }) => Promise<Draft>;
  paint: (input: {
    chatId: string;
    messageId: string;
    request: PictureRequest;
  }) => Promise<StoredPicture>;
  now: () => number;
};

export function createPictureJobs(deps: Deps) {
  let jobs = new Map<string, Job>();
  const runs = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();

  const set = (messageId: string, job: Job | undefined) => {
    jobs = new Map(jobs);
    if (job) jobs.set(messageId, job);
    else jobs.delete(messageId);
    for (const listener of listeners) listener();
  };
  const stopTimer = (messageId: string) => {
    clearTimeout(timers.get(messageId));
    timers.delete(messageId);
  };
  /** Starts a new run of a job; results of older runs are ignored. */
  const nextRun = (messageId: string) => {
    stopTimer(messageId);
    const run = (runs.get(messageId) ?? 0) + 1;
    runs.set(messageId, run);
    return () => runs.get(messageId) === run;
  };
  const base = (job: Job) => ({
    chatId: job.chatId,
    messageId: job.messageId,
    faces: job.faces,
    draft: job.draft,
  });

  const write = async (job: Job) => {
    const isCurrent = nextRun(job.messageId);
    set(job.messageId, { ...base(job), phase: "writing" });
    try {
      const draft = await deps.draft({ chatId: job.chatId, messageId: job.messageId });
      if (!isCurrent()) return;
      const faces = draft.references.length ? draft.references.map((one) => one.hash) : job.faces;
      const paintAt = deps.now() + COUNTDOWN_MS;
      set(job.messageId, { ...base(job), faces, draft, phase: "waiting", paintAt });
      timers.set(
        job.messageId,
        setTimeout(() => void paint(job.messageId), COUNTDOWN_MS),
      );
    } catch (error) {
      if (isCurrent()) {
        set(job.messageId, { ...base(job), phase: "failed", failedWhile: "writing", error });
      }
    }
  };

  const paint = async (messageId: string) => {
    const job = jobs.get(messageId);
    if (!job?.draft) return;
    const isCurrent = nextRun(messageId);
    const request = { ...job.draft.request, prompt: job.draft.request.prompt.trim() };
    set(messageId, { ...base(job), phase: "painting" });
    try {
      const picture = await deps.paint({ chatId: job.chatId, messageId, request });
      if (isCurrent()) set(messageId, { ...base(job), phase: "revealing", picture });
    } catch (error) {
      if (isCurrent()) {
        set(messageId, { ...base(job), phase: "failed", failedWhile: "painting", error });
      }
    }
  };

  const busy = (messageId: string) => {
    const job = jobs.get(messageId);
    return job !== undefined && job.phase !== "failed";
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    all: () => jobs,
    /** Writes a description for the message, shows it for a moment, then paints it. */
    illustrate(input: { chatId: string; messageId: string; faces: string[] }) {
      if (busy(input.messageId)) return;
      void write({ ...input, phase: "writing" });
    },
    /** Paints a description again for the message, without writing a new one. */
    paintAgain(input: {
      chatId: string;
      messageId: string;
      faces: string[];
      request: PictureRequest;
    }) {
      if (busy(input.messageId)) return;
      set(input.messageId, {
        chatId: input.chatId,
        messageId: input.messageId,
        faces: input.faces,
        draft: { request: input.request, references: [] },
        phase: "paused",
      });
      void paint(input.messageId);
    },
    /** Stops the countdown so the description can be read and changed. */
    pause(messageId: string) {
      const job = jobs.get(messageId);
      if (job?.phase !== "waiting" && job?.phase !== "failed") return;
      if (!job.draft) return;
      stopTimer(messageId);
      set(messageId, { ...base(job), phase: "paused" });
    },
    change(messageId: string, changes: Partial<PictureRequest>) {
      const job = jobs.get(messageId);
      if (job?.phase !== "paused" || !job.draft) return;
      set(messageId, {
        ...job,
        draft: { ...job.draft, request: { ...job.draft.request, ...changes } },
      });
    },
    toggleReference(messageId: string, hash: string, isOn: boolean) {
      const job = jobs.get(messageId);
      if (job?.phase !== "paused" || !job.draft) return;
      const request = setReference(job.draft.request, job.draft.references, hash, isOn);
      set(messageId, { ...job, draft: { ...job.draft, request } });
    },
    paint: (messageId: string) => void paint(messageId),
    rewrite(messageId: string) {
      const job = jobs.get(messageId);
      if (job) void write(job);
    },
    retry(messageId: string) {
      const job = jobs.get(messageId);
      if (job?.phase !== "failed") return;
      if (job.failedWhile === "painting") void paint(messageId);
      else void write(job);
    },
    /** Forgets the job; anything still running for it is ignored. */
    close(messageId: string) {
      nextRun(messageId);
      set(messageId, undefined);
    },
  };
}

export type PictureJobs = ReturnType<typeof createPictureJobs>;
