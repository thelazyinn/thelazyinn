import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDriveHelper } from "../../../apps/site/api/drive/_shared.js";
import { nodeDriveAuth, nodeStorageFetch, nodeVault } from "../src/index.js";

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function startHelper(fetchImpl: typeof globalThis.fetch): Promise<string> {
  const helper = createDriveHelper({
    clientId: "cid",
    clientSecret: "csec",
    authUrl: "http://127.0.0.1/google-auth",
    tokenUrl: "http://127.0.0.1/google-token",
    fetch: fetchImpl,
  });
  const server = http.createServer(async (req, res) => {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}${req.url}`;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const request = new Request(url, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
    });
    const path = new URL(url).pathname;
    const reply =
      path === "/api/drive/start"
        ? helper.start(request)
        : path === "/api/drive/callback"
          ? helper.callback(request)
          : await helper.token(request);
    res.writeHead(reply.status, Object.fromEntries(reply.headers.entries()));
    res.end(Buffer.from(await reply.arrayBuffer()));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  closers.push(() => new Promise<void>((done) => server.close(() => done())));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("nodeDriveAuth", () => {
  it("completes desktop loopback PKCE flow and stores tokens in the vault", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-drive-auth-"));
    closers.push(() => rmSync(dir, { recursive: true, force: true }));
    const vault = nodeVault(join(dir, "vault"));

    let tokenCalls = 0;
    const helperUrl = await startHelper(async (_url, init) => {
      tokenCalls += 1;
      const form = new URLSearchParams(String(init?.body ?? ""));
      if (form.get("grant_type") === "authorization_code") {
        expect(form.get("code")).toBe("good-code");
        expect(form.get("code_verifier")).toBeTruthy();
        return new Response(
          JSON.stringify({
            access_token: "at-initial",
            expires_in: 3600,
            refresh_token: "rt-live",
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ access_token: "at-renewed", expires_in: 3600 }), {
        status: 200,
      });
    });

    await nodeDriveAuth(
      { helperUrl, apiOrigin: "http://127.0.0.1:9999", connectionId: "sync-storage" },
      vault,
      async (startUrl) => {
        const startReply = await fetch(startUrl, { redirect: "manual" });
        expect(startReply.status).toBe(302);
        const googleUrl = new URL(startReply.headers.get("location") ?? "");
        const cbUrl = new URL(googleUrl.searchParams.get("redirect_uri") ?? "");
        cbUrl.searchParams.set("code", "good-code");
        cbUrl.searchParams.set("state", googleUrl.searchParams.get("state") ?? "");
        const cbReply = await fetch(cbUrl.href, { redirect: "manual" });
        expect(cbReply.status).toBe(302);
        const localReply = await fetch(cbReply.headers.get("location") ?? "");
        expect(localReply.status).toBe(200);
      },
    );

    expect(tokenCalls).toBe(1);
    const saved = await vault.readKey("sync-storage");
    expect(saved.secret).toBe("rt-live");
    expect(saved.oauth?.accessToken).toBe("at-initial");
    expect(saved.oauth?.tokenUrl).toBe(`${helperUrl}/api/drive/token`);
  });

  it("refreshes and retries a 401 storageFetch in nodeStorageFetch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-drive-refresh-"));
    closers.push(() => rmSync(dir, { recursive: true, force: true }));
    const vault = nodeVault(join(dir, "vault"));

    const helperUrl = await startHelper(
      async () =>
        new Response(JSON.stringify({ access_token: "at-new", expires_in: 3600 }), { status: 200 }),
    );
    const api = http.createServer((req, res) => {
      if (req.headers.authorization === "Bearer at-new") {
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ ok: true }));
      } else {
        res.writeHead(401).end();
      }
    });
    await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
    closers.push(() => new Promise<void>((done) => api.close(() => done())));
    const apiOrigin = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    await vault.saveSecret("drive", {
      origin: apiOrigin,
      headerName: "authorization",
      headerPrefix: "Bearer ",
      secret: "rt-1",
      oauth: {
        tokenUrl: `${helperUrl}/api/drive/token`,
        accessToken: "at-stale",
        expiresAt: Date.now() + 3600_000,
      },
    });

    const reply = await nodeStorageFetch(
      { url: `${apiOrigin}/drive/v3/files`, method: "GET", connectionId: "drive" },
      vault,
    );
    expect(reply.status).toBe(200);
    expect((await vault.readKey("drive")).oauth?.accessToken).toBe("at-new");
  });
});
