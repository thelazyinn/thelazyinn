/** A search pattern from a lorebook, already known to be one the browser can read. */
export type Pattern = { readonly source: string; readonly flags: string };
export type PatternJob = { readonly pattern: Pattern; readonly text: string };
/** `null` when it couldn't be told in time. */
export type PatternAnswer = boolean | null;

/** The part of a web worker this needs, so tests can give one from Node. */
export type PatternWorker = {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
};

/** One pattern on one text. */
const ONE_MS = 500;
/** Everything asked for at once, so a book full of bad patterns can't hold up a reply. */
const ALL_MS = 2_000;
const START_MS = 5_000;

export const patternId = ({ source, flags }: Pattern): string => `${flags}/${source}`;

export type PatternScope = Pick<PatternWorker, "postMessage" | "onmessage">;

/** What runs inside the worker: it answers one job after the other, in order. */
export function answerPatterns(scope: PatternScope): void {
  scope.onmessage = ({ data }) => {
    for (const { pattern, text } of data as PatternJob[]) {
      scope.postMessage(new RegExp(pattern.source, pattern.flags).test(text));
    }
  };
  scope.postMessage("ready");
}

/**
 * Runs strangers' patterns in a worker that is stopped when one takes too long. Such a pattern is
 * remembered and not tried again until the app restarts.
 */
export class PatternRunner {
  private readonly slow = new Set<string>();
  private worker: PatternWorker | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly spawn: () => PatternWorker,
    private readonly limits = { one: ONE_MS, all: ALL_MS, start: START_MS },
  ) {}

  isSlow(pattern: Pattern): boolean {
    return this.slow.has(patternId(pattern));
  }

  run(jobs: readonly PatternJob[]): Promise<PatternAnswer[]> {
    const mine = this.queue.then(() => this.runNow(jobs));
    this.queue = mine.catch(() => undefined);
    return mine;
  }

  close(): void {
    this.worker?.terminate();
    this.worker = undefined;
  }

  private async runNow(jobs: readonly PatternJob[]): Promise<PatternAnswer[]> {
    const answers: PatternAnswer[] = jobs.map(() => null);
    const end = Date.now() + this.limits.all;
    let at = 0;
    while (at < jobs.length && Date.now() < end) {
      const todo = jobs
        .map((job, index) => ({ job, index }))
        .slice(at)
        .filter(({ job }) => !this.isSlow(job.pattern));
      if (todo.length === 0) break;
      const worker = await this.start();
      const done = await this.ask(
        worker,
        todo.map(({ job }) => job),
        end,
      );
      done.forEach((answer, i) => {
        const index = todo[i]?.index;
        if (index !== undefined) answers[index] = answer;
      });
      const stuck = todo[done.length];
      if (!stuck) break;
      this.close();
      if (Date.now() < end) this.slow.add(patternId(stuck.job.pattern));
      at = stuck.index + 1;
    }
    return answers;
  }

  private start(): Promise<PatternWorker> {
    if (this.worker) return Promise.resolve(this.worker);
    const worker = this.spawn();
    return new Promise((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error("The lorebook pattern worker didn't start"));
      };
      const timer = setTimeout(fail, this.limits.start);
      worker.onerror = fail;
      worker.onmessage = () => {
        clearTimeout(timer);
        this.worker = worker;
        resolve(worker);
      };
    });
  }

  /** The answers that came in time. Fewer than asked for means the next one is stuck. */
  private ask(worker: PatternWorker, jobs: readonly PatternJob[], end: number): Promise<boolean[]> {
    return new Promise((resolve) => {
      const answers: boolean[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(timer);
        worker.onmessage = null;
        worker.onerror = null;
        resolve(answers);
      };
      const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(finish, Math.max(1, Math.min(this.limits.one, end - Date.now())));
      };
      worker.onerror = finish;
      worker.onmessage = ({ data }) => {
        answers.push(data === true);
        if (answers.length === jobs.length) finish();
        else wait();
      };
      wait();
      worker.postMessage(jobs);
    });
  }
}
