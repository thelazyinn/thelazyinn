import { EngineError } from "../engine/errors.js";
import { addressed, kindByName, PICTURE_SHAPES } from "../pictures/styles.js";
import type { ModelKind } from "../pictures/types.js";
import { baseOf, fileIn, isRecord, send, sendForm, sendJson, texts } from "./http.js";
import { MAX_REFERENCES, painted } from "./pictures.js";
import type { ListedModel, PaintContext, PictureRequest, ServiceAdapter } from "./types.js";

/** Stands in the model list for a workflow the person made themselves. */
export const OWN_WORKFLOW = "workflow";
const LOOK_AGAIN = 1_000;
const MAX_WORKFLOW = 500_000;

type Node = { class_type: string; inputs: Record<string, unknown> };
type Workflow = Record<string, Node>;

/** Reads what ComfyUI saves with "Export (API)". */
export function readWorkflow(text: string): Workflow {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new EngineError("INVALID", "The workflow isn't complete JSON", { cause });
  }
  const nodes = isRecord(raw) ? Object.entries(raw) : [];
  const isNode = (node: unknown): node is Node =>
    isRecord(node) && typeof node.class_type === "string" && isRecord(node.inputs);
  if (nodes.length === 0 || !nodes.every(([, node]) => isNode(node))) {
    throw new EngineError("INVALID", 'Save the workflow in ComfyUI with "Export (API)"');
  }
  return raw as Workflow;
}

const pictureNodes = (workflow: Workflow) =>
  Object.keys(workflow)
    .filter((id) => workflow[id]?.class_type === "LoadImage")
    .sort((a, b) => Number(a) - Number(b));

/** What kind of model a workflow runs, by the names of the files it loads. */
export function kindOfWorkflow(workflow: Workflow): ModelKind | undefined {
  const files = Object.values(workflow).flatMap(({ inputs }) =>
    ["ckpt_name", "unet_name", "model_name"].flatMap((name) => inputs[name]),
  );
  return texts(files).flatMap((file) => kindByName(file) ?? [])[0];
}

/** The node a link points to, going back through the ones in between, until it holds words. */
function wordsBehind(
  workflow: Workflow,
  link: unknown,
  seen = new Set<string>(),
): Node | undefined {
  const id = Array.isArray(link) ? String(link[0]) : undefined;
  const node = id === undefined || seen.has(id) ? undefined : workflow[id];
  if (!node || id === undefined) return undefined;
  seen.add(id);
  if (["text", "prompt", "text_g", "clip_l"].some((key) => typeof node.inputs[key] === "string")) {
    return node;
  }
  for (const input of Object.values(node.inputs)) {
    const found = wordsBehind(workflow, input, seen);
    if (found) return found;
  }
  return undefined;
}

function write(node: Node | undefined, words: string): boolean {
  if (!node) return false;
  let wrote = false;
  for (const key of ["text", "prompt", "text_g", "text_l", "clip_l", "t5xxl"]) {
    if (typeof node.inputs[key] === "string") {
      node.inputs[key] = words;
      wrote = true;
    }
  }
  return wrote;
}

export function fillWorkflow(
  workflow: Workflow,
  given: { prompt: string; leaveOut: string; width: number; height: number; pictures: string[] },
): Workflow {
  const filled = structuredClone(workflow);
  const nodes = Object.values(filled);
  let hasPrompt = false;
  for (const { inputs } of nodes) {
    for (const [name, value] of Object.entries(inputs)) {
      if (typeof value !== "string" || !/\{\{(prompt|leaveOut)\}\}/.test(value)) continue;
      if (value.includes("{{prompt}}")) hasPrompt = true;
      inputs[name] = value
        .replaceAll("{{prompt}}", () => given.prompt)
        .replaceAll("{{leaveOut}}", () => given.leaveOut);
    }
  }
  if (!hasPrompt) {
    const guided = nodes.find((node) => Array.isArray(node.inputs.positive));
    const wanted = wordsBehind(
      filled,
      guided?.inputs.positive ??
        nodes.find((node) => Array.isArray(node.inputs.conditioning))?.inputs.conditioning,
    );
    const avoided = wordsBehind(filled, guided?.inputs.negative);
    if (!write(wanted, given.prompt)) {
      throw new EngineError(
        "INVALID",
        "The app can't tell where the description goes. Write {{prompt}} there in the workflow",
      );
    }
    if (avoided !== wanted) write(avoided, given.leaveOut);
  }
  for (const node of nodes) {
    if (/^Empty.*Latent/.test(node.class_type)) {
      if (typeof node.inputs.width === "number") node.inputs.width = given.width;
      if (typeof node.inputs.height === "number") node.inputs.height = given.height;
    }
    for (const name of ["seed", "noise_seed"]) {
      if (typeof node.inputs[name] === "number") {
        node.inputs[name] = Math.floor(Math.random() * 2 ** 48);
      }
    }
  }
  const last = given.pictures.at(-1);
  for (const [index, id] of pictureNodes(filled).entries()) {
    const picture = given.pictures[index] ?? last;
    const node = filled[id];
    if (node && picture) node.inputs.image = picture;
  }
  return filled;
}

/** Refuses a workflow the app can't use, and says what it can tell about a good one. */
export function checkWorkflow(text: string): { kind: ModelKind | null; pictures: number } {
  if (text.length > MAX_WORKFLOW) throw new EngineError("INVALID", "The workflow is too large");
  const workflow = readWorkflow(text);
  fillWorkflow(workflow, { prompt: "a", leaveOut: "", width: 512, height: 512, pictures: [] });
  return {
    kind: kindOfWorkflow(workflow) ?? null,
    pictures: Math.min(pictureNodes(workflow).length, MAX_REFERENCES),
  };
}

/** What ComfyUI itself starts with, for one model file. */
const plainWorkflow = (model: string): Workflow => ({
  "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: model } },
  "2": { class_type: "CLIPTextEncode", inputs: { text: "", clip: ["1", 1] } },
  "3": { class_type: "CLIPTextEncode", inputs: { text: "", clip: ["1", 1] } },
  "4": { class_type: "EmptyLatentImage", inputs: { width: 0, height: 0, batch_size: 1 } },
  "5": {
    class_type: "KSampler",
    inputs: {
      seed: 0,
      steps: 28,
      cfg: 5,
      sampler_name: "euler_ancestral",
      scheduler: "normal",
      denoise: 1,
      model: ["1", 0],
      positive: ["2", 0],
      negative: ["3", 0],
      latent_image: ["4", 0],
    },
  },
  "6": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["1", 2] } },
  "7": { class_type: "SaveImage", inputs: { filename_prefix: "LazyInn", images: ["6", 0] } },
});

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });

async function finished(ctx: PaintContext, id: string): Promise<string> {
  for (;;) {
    const answer = await send(ctx, `${baseOf(ctx)}/history/${encodeURIComponent(id)}`, {});
    const all: unknown = await answer.json().catch(() => undefined);
    const job = isRecord(all) ? all[id] : undefined;
    if (isRecord(job)) {
      const outputs = isRecord(job.outputs) ? Object.values(job.outputs) : [];
      const pictures = outputs.flatMap((one) =>
        isRecord(one) && Array.isArray(one.images) ? one.images.filter(isRecord) : [],
      );
      const picture = pictures.find((one) => one.type === "output") ?? pictures[0];
      if (picture && typeof picture.filename === "string") {
        const query = new URLSearchParams({
          filename: picture.filename,
          subfolder: String(picture.subfolder ?? ""),
          type: String(picture.type ?? "output"),
        });
        return `${baseOf(ctx)}/view?${query}`;
      }
      const status = isRecord(job.status) ? job.status : {};
      const said = Array.isArray(status.messages)
        ? status.messages.flatMap((one) =>
            Array.isArray(one) && isRecord(one[1]) ? texts([one[1].exception_message]) : [],
          )
        : [];
      throw new EngineError("PROVIDER_ERROR", "ComfyUI finished without a picture", {
        providerMessage: said[0]?.slice(0, 400),
      });
    }
    await wait(LOOK_AGAIN, ctx.signal);
  }
}

/** Takes a job nobody waits for any more out of the queue, or stops it when it is being painted. */
async function stopJob(ctx: PaintContext, id: string): Promise<void> {
  const own = { ...ctx, signal: AbortSignal.timeout(5_000) };
  const json = { "content-type": "application/json" };
  await send(own, `${baseOf(ctx)}/queue`, json, JSON.stringify({ delete: [id] }));
  const queue: unknown = await (await send(own, `${baseOf(ctx)}/queue`, {})).json();
  const running = isRecord(queue) && Array.isArray(queue.queue_running) ? queue.queue_running : [];
  // Older versions stop whatever is running, so only ask while that is this job.
  if (!running.some((job) => Array.isArray(job) && job[1] === id)) return;
  await send(own, `${baseOf(ctx)}/interrupt`, json, JSON.stringify({ prompt_id: id }));
}

const readCheckpoints = (body: unknown): ListedModel[] => {
  const node = isRecord(body) ? body.CheckpointLoaderSimple : undefined;
  const input = isRecord(node) && isRecord(node.input) ? node.input.required : undefined;
  const field = isRecord(input) && Array.isArray(input.ckpt_name) ? input.ckpt_name : [];
  // Newer versions write ["COMBO", {options}] where older ones write [names].
  const names = Array.isArray(field[0]) ? field[0] : isRecord(field[1]) ? field[1].options : [];
  return texts(names).map((id) => ({ id, info: { can: ["pictures"] } }));
};

export const comfyui: ServiceAdapter = {
  id: "comfyui",
  name: "ComfyUI",
  protocol: "openai-completions",
  baseUrl: "http://localhost:8188",
  usesKey: false,
  isLocal: true,
  isUntried: true,
  lists: [
    {
      path: "/system_stats",
      read: (body) =>
        isRecord(body) && isRecord(body.system)
          ? [{ id: OWN_WORKFLOW, info: { name: "My own workflow", can: ["pictures"] } }]
          : [],
    },
    { path: "/object_info/CheckpointLoaderSimple", read: readCheckpoints },
  ],
  guess: () => ["pictures"],
  hasText: false,
  pictures: {
    asksKind: true,
    references: (modelId, _, { workflow }) =>
      modelId === OWN_WORKFLOW && workflow
        ? Math.min(pictureNodes(readWorkflow(workflow)).length, MAX_REFERENCES)
        : 0,
    async paint(ctx, request: PictureRequest) {
      const { sizes, workflow } = ctx.options;
      if (ctx.modelId === OWN_WORKFLOW && !workflow) {
        throw new EngineError("INVALID", "Add your ComfyUI workflow in Settings → Models");
      }
      const base =
        ctx.modelId === OWN_WORKFLOW ? readWorkflow(workflow ?? "") : plainWorkflow(ctx.modelId);
      const pictures: string[] = [];
      for (const hash of request.references) {
        const file = await ctx.reference(hash);
        const form = new FormData();
        const extension = file.type.split("/")[1] ?? "png";
        form.append("image", file, `lazyinn-${hash.slice(0, 16)}.${extension}`);
        form.append("overwrite", "true");
        const { name, subfolder } = await sendForm(ctx, `${baseOf(ctx)}/upload/image`, form);
        if (typeof name === "string") pictures.push(subfolder ? `${subfolder}/${name}` : name);
      }
      const [width, height] = (sizes ?? PICTURE_SHAPES)[request.size];
      const { leaveOut } = request;
      const prompt = addressed(ctx.options.kind, request);
      const answer = await sendJson(ctx, `${baseOf(ctx)}/prompt`, {
        prompt: fillWorkflow(base, { prompt, leaveOut, width, height, pictures }),
      });
      if (typeof answer.prompt_id !== "string") {
        throw new EngineError("PROVIDER_ERROR", "ComfyUI didn't take the workflow");
      }
      const id = answer.prompt_id;
      const address = await finished(ctx, id).catch((error: unknown) => {
        // The person has already left, so a job that can't be stopped has nobody to tell.
        if (ctx.signal.aborted) void stopJob(ctx, id).catch(() => undefined);
        throw error;
      });
      const picture = await send(ctx, address, {});
      return painted(await fileIn(picture));
    },
  },
};
