import type { PictureRequest, StoredPicture } from "@thelazyinn/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTDOWN_MS, createPictureJobs } from "../src/screens/pictures/jobStore";

const REQUEST: PictureRequest = {
  prompt: "A lantern-lit room",
  leaveOut: "",
  size: "portrait",
  references: ["a"],
};
const PICTURE = { id: "p1", hash: "h1" } as StoredPicture;
const AT = { chatId: "c", messageId: "m", faces: ["face"] };

function setup() {
  const drafts: { resolve: (value: unknown) => void; reject: (error: unknown) => void }[] = [];
  const painted: PictureRequest[] = [];
  let paintResult: () => Promise<StoredPicture> = async () => PICTURE;
  const jobs = createPictureJobs({
    draft: () =>
      new Promise((resolve, reject) =>
        drafts.push({ resolve: resolve as (value: unknown) => void, reject }),
      ),
    paint: async ({ request }) => {
      painted.push(request);
      return paintResult();
    },
    now: () => Date.now(),
  });
  const job = () => jobs.all().get("m");
  const written = async () => {
    drafts.shift()?.resolve({ request: REQUEST, references: [{ hash: "a", name: "Mira" }] });
    await vi.waitFor(() => expect(job()?.phase).toBe("waiting"));
  };
  return {
    jobs,
    job,
    drafts,
    painted,
    written,
    failPaint: (error: Error) => {
      paintResult = async () => {
        throw error;
      };
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("picture jobs", () => {
  it("writes, waits, then paints on its own and reveals the picture", async () => {
    const { jobs, job, painted, written } = setup();
    jobs.illustrate(AT);
    expect(job()?.phase).toBe("writing");
    await written();
    expect(job()?.faces).toEqual(["a"]);
    expect(painted).toEqual([]);
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS);
    await vi.waitFor(() => expect(job()?.phase).toBe("revealing"));
    expect(painted).toEqual([REQUEST]);
    jobs.close("m");
    expect(job()).toBeUndefined();
  });

  it("stops the countdown on pause, and paints the changed description", async () => {
    const { jobs, job, painted, written } = setup();
    jobs.illustrate(AT);
    await written();
    jobs.pause("m");
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS * 2);
    expect(job()?.phase).toBe("paused");
    expect(painted).toEqual([]);
    jobs.change("m", { prompt: "  A quiet harbour  ", size: "landscape" });
    jobs.toggleReference("m", "a", false);
    jobs.paint("m");
    await vi.waitFor(() => expect(job()?.phase).toBe("revealing"));
    expect(painted).toEqual([
      { prompt: "A quiet harbour", leaveOut: "", size: "landscape", references: [] },
    ]);
  });

  it("ignores a description that arrives after the job was closed", async () => {
    const { jobs, job, drafts, painted } = setup();
    jobs.illustrate(AT);
    jobs.close("m");
    drafts.shift()?.resolve({ request: REQUEST, references: [] });
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS);
    expect(job()).toBeUndefined();
    expect(painted).toEqual([]);
  });

  it("does not start a second job for the same message", async () => {
    const { jobs, drafts } = setup();
    jobs.illustrate(AT);
    jobs.illustrate(AT);
    expect(drafts).toHaveLength(1);
  });

  it("keeps the description when painting fails, so it can be tried again", async () => {
    const { jobs, job, painted, written, failPaint } = setup();
    failPaint(new Error("no"));
    jobs.illustrate(AT);
    await written();
    jobs.paint("m");
    await vi.waitFor(() =>
      expect(job()).toMatchObject({ phase: "failed", failedWhile: "painting" }),
    );
    jobs.retry("m");
    await vi.waitFor(() => expect(painted).toHaveLength(2));
  });

  it("writes again after a failed description", async () => {
    const { jobs, job, drafts } = setup();
    jobs.illustrate(AT);
    drafts.shift()?.reject(new Error("no"));
    await vi.waitFor(() =>
      expect(job()).toMatchObject({ phase: "failed", failedWhile: "writing" }),
    );
    jobs.retry("m");
    expect(job()?.phase).toBe("writing");
    expect(drafts).toHaveLength(1);
  });

  it("paints again straight away from an earlier description", async () => {
    const { jobs, job, painted } = setup();
    jobs.paintAgain({ ...AT, request: REQUEST });
    await vi.waitFor(() => expect(job()?.phase).toBe("revealing"));
    expect(painted).toEqual([REQUEST]);
  });
});
