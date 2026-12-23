/** Engines that sync through a pretend storage. */
import type { SyncStorage } from "knapsync";
import { type PretendStorage, pretendStorage } from "knapsync/testing";
import type { Engine } from "../src/index.js";
import { connected, PASSPHRASE, setup } from "./engine-setup.js";

/** What one engine shows of its stories, cards and pictures. */
export async function library(engine: Engine) {
  const { chats } = await engine.request("chats.list", {});
  const stories = [];
  for (const chat of [...chats].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const open = await engine.request("chats.open", { id: chat.id });
    stories.push({
      title: open.title,
      cast: open.cast.map((one) => [one.name, one.avatarHash]),
      messages: open.messages.map((m) => [m.id, m.role, m.parts, m.versionIds]),
    });
  }
  const characters = await engine.request("characters.list");
  return {
    stories,
    characters: characters
      .map((c) => [c.id, c.name, c.avatarHash])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  };
}

/** `phoneStorage` is the same storage, reached in a way the test can cut off. */
export async function two(
  storage: PretendStorage = pretendStorage(),
  phoneStorage: SyncStorage = storage,
) {
  const phone = await connected(undefined, { syncStorage: phoneStorage });
  await phone.engine.request("sync.setUp", {
    name: "phone",
    passphrase: PASSPHRASE,
    kind: { app: "android", os: "android" },
  });
  const code = await phone.platform.sync.showCode();
  const laptop = await setup(undefined, phone.ai, { syncStorage: storage });
  await laptop.engine.request("sync.join", {
    name: "laptop",
    passphrase: PASSPHRASE,
    kind: { app: "desktop", os: "mac" },
  });
  await phone.engine.request("sync.now");
  await catchUp(laptop.engine, phone.engine);
  return { storage, code, phone, laptop };
}

/** The first sends what it has and the second takes it, then the other way. */
export async function catchUp(from: Engine, to: Engine) {
  for (let i = 0; i < 2; i++) {
    await from.request("sync.now");
    await to.request("sync.now");
  }
}
