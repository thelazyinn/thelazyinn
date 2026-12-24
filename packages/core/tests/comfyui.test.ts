import type { StreamFetchRequest } from "@thelazyinn/platform";
import { describe, expect, it, vi } from "vitest";
import { checkWorkflow, comfyui, OWN_WORKFLOW } from "../src/services/comfyui.js";
import type { PaintContext } from "../src/services/types.js";
import { PNG } from "./engine-setup.js";

const REQUEST = {
  prompt: "1girl, cloak",
  leaveOut: "text",
  size: "portrait" as const,
  references: [] as string[],
};

/** Someone's own workflow: the words pass through a node in between, and it takes a picture. */
const WORKFLOW = {
  "4": { class_type: "UNETLoader", inputs: { unet_name: "flux2-dev.safetensors" } },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "old words", clip: ["9", 0] } },
  "7": { class_type: "FluxGuidance", inputs: { guidance: 3.5, conditioning: ["6", 0] } },
  "8": { class_type: "CLIPTextEncode", inputs: { text: "old avoid", clip: ["9", 0] } },
  "12": { class_type: "LoadImage", inputs: { image: "example.png" } },
  "13": {
    class_type: "KSampler",
    inputs: { seed: 5, positive: ["7", 0], negative: ["8", 0], latent_image: ["14", 0] },
  },
  "14": { class_type: "EmptySD3LatentImage", inputs: { width: 1, height: 1, batch_size: 1 } },
};

function server(options: PaintContext["options"], modelId: string, history: unknown) {
  const sent: StreamFetchRequest[] = [];
  const ctx: PaintContext = {
    platform: {
      streamFetch: async (request) => {
        sent.push(request);
        const { pathname } = new URL(request.url);
        if (pathname === "/upload/image") return Response.json({ name: "up.png", subfolder: "" });
        if (pathname === "/prompt") return Response.json({ prompt_id: "job" });
        if (pathname === "/history/job") return Response.json({ job: history });
        if (pathname === "/queue") return Response.json({ queue_running: [[0, "job", {}]] });
        if (pathname === "/interrupt") return new Response();
        return new Response(PNG);
      },
    },
    connection: {
      id: "c",
      name: "ComfyUI",
      service: "comfyui",
      protocol: "openai-completions",
      baseUrl: "http://localhost:8188",
      usesKey: false,
    },
    modelId,
    info: {},
    options,
    signal: new AbortController().signal,
    reference: async () => new Blob([PNG], { type: "image/png" }),
  };
  const paint = comfyui.pictures?.paint as NonNullable<typeof comfyui.pictures>["paint"];
  const graph = () =>
    JSON.parse(String(sent.find((one) => one.url.endsWith("/prompt"))?.body)).prompt;
  return { ctx, sent, paint, graph };
}
const DONE = {
  outputs: { "7": { images: [{ filename: "a b.png", subfolder: "x", type: "output" }] } },
};

describe("ComfyUI", () => {
  it("paints with a model file and reads the picture", async () => {
    const { ctx, sent, paint, graph } = server({ kind: "pony" }, "pony.safetensors", DONE);
    const made = await paint(ctx, REQUEST);
    expect(Buffer.from(await made.bytes.arrayBuffer()).equals(PNG)).toBe(true);
    expect(graph()["1"].inputs.ckpt_name).toBe("pony.safetensors");
    expect(graph()["2"].inputs.text).toBe("1girl, cloak");
    expect(graph()["3"].inputs.text).toBe("text");
    expect(graph()["4"].inputs).toMatchObject({ width: 832, height: 1216 });
    expect(sent.at(-1)?.url).toBe(
      "http://localhost:8188/view?filename=a+b.png&subfolder=x&type=output",
    );
  });

  it("fills in someone's own workflow, with portraits", async () => {
    const workflow = JSON.stringify(WORKFLOW);
    expect(checkWorkflow(workflow)).toEqual({ kind: "instructions", pictures: 1 });
    const { ctx, paint, graph } = server({ kind: "instructions", workflow }, OWN_WORKFLOW, DONE);
    await paint(ctx, { ...REQUEST, references: ["h1"] });
    expect(graph()["6"].inputs.text).toBe("1girl, cloak");
    expect(graph()["8"].inputs.text).toBe("text");
    expect(graph()["12"].inputs.image).toBe("up.png");
    expect(graph()["14"].inputs.height).toBe(1216);
    expect(graph()["13"].inputs.seed).not.toBe(5);
  });

  it("uses the marks when a workflow has them", async () => {
    const workflow = JSON.stringify({
      "1": { class_type: "Odd", inputs: { words: "best, {{prompt}}", bad: "{{leaveOut}}" } },
    });
    const { ctx, paint, graph } = server({ kind: "pony", workflow }, OWN_WORKFLOW, DONE);
    await paint(ctx, { ...REQUEST, prompt: "a $& b" });
    expect(graph()["1"].inputs).toEqual({ words: "best, a $& b", bad: "text" });
  });

  it("refuses what isn't a workflow, or one without a place for the words", () => {
    for (const text of [
      "{",
      "[]",
      '{"nodes": []}',
      '{"1": {"class_type": "SaveImage", "inputs": {}}}',
    ]) {
      expect(() => checkWorkflow(text)).toThrowError(expect.objectContaining({ code: "INVALID" }));
    }
  });

  it("stops the job in ComfyUI when it is cancelled", async () => {
    const { ctx, sent, paint } = server({ kind: "pony" }, "pony.safetensors", undefined);
    const stop = new AbortController();
    const painting = paint({ ...ctx, signal: stop.signal }, REQUEST);
    const failed = expect(painting).rejects.toBeDefined();
    await vi.waitFor(() => expect(sent.at(-1)?.url).toContain("/history/job"));
    stop.abort();
    await failed;
    await vi.waitFor(() => expect(sent.at(-1)?.url).toBe("http://localhost:8188/interrupt"));
    const asked = sent.filter((one) => /\/(queue|interrupt)$/.test(one.url) && one.body);
    expect(asked.map((one) => JSON.parse(String(one.body)))).toEqual([
      { delete: ["job"] },
      { prompt_id: "job" },
    ]);
  });

  it("says what ComfyUI said when a job fails", async () => {
    const { ctx, paint } = server({ kind: "pony" }, "pony.safetensors", {
      outputs: {},
      status: { messages: [["execution_error", { exception_message: "Out of memory" }]] },
    });
    await expect(paint(ctx, REQUEST)).rejects.toMatchObject({ providerMessage: "Out of memory" });
  });
});
