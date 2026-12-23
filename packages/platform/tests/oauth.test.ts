import { describe, expect, it } from "vitest";
import { applySavedKey } from "../src/net.js";
import { createPkce, refreshOAuthKey, runOAuthStorageFetch } from "../src/oauth.js";
import type { SavedKey } from "../src/types.js";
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

describe("OAuth storage keys", () => {
  it("generates base64url PKCE pairs", async () => {
    const pkce = await createPkce();
    expect(pkce.state).toMatch(/^[\w-]{16,}$/);
    expect(pkce.verifier).toMatch(/^[\w-]{32,}$/);
    expect(pkce.challenge).toMatch(/^[\w-]{32,}$/);
    expect(pkce.challenge).not.toBe(pkce.verifier);
  });

  it("refuses to use an OAuth storage key in applySavedKey", () => {
    const key: SavedKey = {
      origin: "https://www.googleapis.com",
      headerName: "authorization",
      secret: "refresh-token",
      oauth: { tokenUrl: "https://thelazyinn.app/api/drive/token" },
    };
    expect(() => applySavedKey("https://www.googleapis.com/drive/v3/files", {}, key)).toThrow(
      /sync storage/,
    );
  });

  it("renames a secret inside the vault without exposing it", async () => {
    const vault = memoryVault();
    await vault.saveSecret("tmp", {
      origin: "https://www.googleapis.com",
      headerName: "authorization",
      secret: "rt-1",
    });
    await vault.renameSecret("tmp", "live");
    expect(await vault.hasSecret("tmp")).toBe(false);
    expect(await vault.hasSecret("live")).toBe(true);
    expect((await vault.readKey("live")).secret).toBe("rt-1");
  });

  it("refreshes expired tokens once across concurrent requests and retries once on 401", async () => {
    const vault = memoryVault();
    const initial: SavedKey = {
      origin: "https://www.googleapis.com",
      headerName: "authorization",
      headerPrefix: "Bearer ",
      secret: "rt-1",
      oauth: {
        tokenUrl: "https://thelazyinn.app/api/drive/token",
        accessToken: "at-old",
        expiresAt: 1000,
      },
    };
    await vault.saveSecret("drive", initial);

    let refreshCount = 0;
    const sendToken = async () => {
      refreshCount += 1;
      await Promise.resolve();
      return new Response(
        JSON.stringify({ access_token: `at-${refreshCount}`, expires_in: 3600 }),
        { status: 200 },
      );
    };

    const seenAuth: string[] = [];
    const results = await Promise.all([
      runOAuthStorageFetch({
        url: "https://www.googleapis.com/drive/v3/files",
        connectionId: "drive",
        key: initial,
        vault,
        sendToken,
        now: () => 5000,
        sendRequest: async (headers) => {
          seenAuth.push(headers.authorization ?? "");
          return new Response("ok", { status: 200 });
        },
      }),
      runOAuthStorageFetch({
        url: "https://www.googleapis.com/drive/v3/files",
        connectionId: "drive",
        key: initial,
        vault,
        sendToken,
        now: () => 5000,
        sendRequest: async (headers) => {
          seenAuth.push(headers.authorization ?? "");
          return new Response("ok", { status: 200 });
        },
      }),
    ]);

    expect(refreshCount).toBe(1);
    expect(seenAuth).toEqual(["Bearer at-1", "Bearer at-1"]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect((await vault.readKey("drive")).oauth?.accessToken).toBe("at-1");

    // 401 on an unexpired token refreshes once and retries.
    const fresh = await vault.readKey("drive");
    let attempts = 0;
    const retried = await runOAuthStorageFetch({
      url: "https://www.googleapis.com/drive/v3/files",
      connectionId: "drive",
      key: fresh,
      vault,
      sendToken,
      now: () => 6000,
      sendRequest: async (headers) => {
        attempts += 1;
        return headers.authorization === "Bearer at-1"
          ? new Response("expired", { status: 401 })
          : new Response("ok", { status: 200 });
      },
    });
    expect(attempts).toBe(2);
    expect(refreshCount).toBe(2);
    expect(retried.status).toBe(200);
  });

  it("blocks sending an OAuth token to another origin", async () => {
    const vault = memoryVault();
    const key: SavedKey = {
      origin: "https://www.googleapis.com",
      headerName: "authorization",
      secret: "rt-1",
      oauth: {
        tokenUrl: "https://thelazyinn.app/api/drive/token",
        accessToken: "at-1",
        expiresAt: Number.MAX_SAFE_INTEGER,
      },
    };
    await expect(
      runOAuthStorageFetch({
        url: "https://evil.example/steal",
        connectionId: "drive",
        key,
        vault,
        sendToken: async () => new Response("", { status: 500 }),
        sendRequest: async () => new Response("", { status: 200 }),
      }),
    ).rejects.toMatchObject({ code: "ORIGIN_MISMATCH" });
  });

  const expired: SavedKey = {
    origin: "https://www.googleapis.com",
    headerName: "authorization",
    secret: "rt-1",
    oauth: { tokenUrl: "https://thelazyinn.app/api/drive/token" },
  };

  it("gives up on a renewal that never answers", async () => {
    const hangs = (_url: string, { signal }: { signal?: AbortSignal }) =>
      new Promise<Response>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    await expect(
      refreshOAuthKey(memoryVault(), "drive", expired, hangs, Date.now, 1),
    ).rejects.toBeDefined();
  });

  it("counts as signed out only when Google says so", async () => {
    const replies = (status: number, error: string) => async () =>
      new Response(JSON.stringify({ error }), { status });
    const renew = (status: number, error: string) =>
      refreshOAuthKey(memoryVault(), "drive", expired, replies(status, error));
    expect(await renew(401, "denied")).toBeNull();
    await expect(renew(403, "blocked")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    await expect(renew(502, "invalid_client")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });
});
