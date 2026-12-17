import { describe, expect, it } from "vitest";
import { createPageBridge, type PageRequest, type Send } from "../src/page-bridge.js";
import { VaultCore, type VaultStorage } from "../src/vault-core.js";

function memoryVault(): VaultCore {
  let file: Uint8Array | undefined;
  let key: CryptoKey | undefined;
  const storage: VaultStorage = {
    read: async () => file,
    write: async (bytes) => {
      file = bytes;
    },
    remove: async () => {
      file = undefined;
    },
    async deviceKey() {
      key ??= await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ]);
      return key;
    },
    removeDeviceKey: async () => {
      key = undefined;
    },
  };
  return new VaultCore(storage);
}

function setup() {
  const calls: { lane: string; url: string; request: PageRequest }[] = [];
  const lane =
    (name: string): Send =>
    async (url, request) => {
      calls.push({ lane: name, url, request });
      return new Response("ok");
    };
  const vault = memoryVault();
  const bridge = createPageBridge(vault, {
    stream: lane("stream"),
    addon: lane("addon"),
    bytes: lane("bytes"),
  });
  return { calls, vault, bridge };
}

describe("streamFetch bytes", () => {
  it("sends bytes requests through the bytes sender with the saved key and no redirects", async () => {
    const { calls, vault, bridge } = setup();
    const origin = "https://api.example.com";
    await vault.saveSecret("c1", { secret: "k1", origin, headerName: "Authorization" });
    const body = new Uint8Array([0, 1, 255]);
    await bridge.streamFetch({
      url: `${origin}/images`,
      connectionId: "c1",
      method: "POST",
      body,
      bytes: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.lane).toBe("bytes");
    expect(calls[0]?.request.body).toBe(body);
    expect(calls[0]?.request.redirect).toBe("error");
    expect(calls[0]?.request.headers.Authorization).toBe("k1");
  });

  it("follows redirects for keyless bytes requests", async () => {
    const { calls, bridge } = setup();
    await bridge.streamFetch({ url: "https://files.example.com/a.png", bytes: true });
    expect(calls[0]?.lane).toBe("bytes");
    expect(calls[0]?.request.redirect).toBe("follow");
  });

  it("keeps the stream sender for ordinary requests", async () => {
    const { calls, bridge } = setup();
    await bridge.streamFetch({ url: "https://api.example.com/chat", method: "POST", body: "{}" });
    expect(calls[0]?.lane).toBe("stream");
  });

  it("refuses a bytes body unless bytes is set", async () => {
    const { calls, bridge } = setup();
    await expect(
      bridge.streamFetch({
        url: "https://api.example.com/x",
        method: "POST",
        body: new Uint8Array(2),
      }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(calls).toHaveLength(0);
  });
});

describe("streamFetch bytes limit", () => {
  it("stops a bytes reply larger than 40 MB", async () => {
    const big: Send = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(8 * 1024 * 1024));
          },
        }),
      );
    const bridge = createPageBridge(memoryVault(), { stream: big, addon: big, bytes: big });
    const response = await bridge.streamFetch({
      url: "https://cdn.example.com/p.png",
      bytes: true,
    });
    await expect(response.arrayBuffer()).rejects.toThrow("larger than 40 MB");
  });
});
