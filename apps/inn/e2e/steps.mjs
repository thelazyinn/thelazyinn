// Steps shared by the end-to-end checks.
import { waitUntil } from "./cdp.mjs";

export async function step(name, work) {
  const started = Date.now();
  await work();
  console.log(`✓ ${name} (${Date.now() - started} ms)`);
}

export async function firstStart(page, ai, key) {
  await page.waitForText("Connect an AI");
  await page.click("Service");
  await page.click("Another service");
  await page.type("Name", "Test service");
  await page.type("Address", ai.url);
  await page.type("Key", key);
  await page.click("Connect");
  await page.click("Choose a model");
  await page.waitForText("Remembers about");
  await page.click("test-model");
  await page.waitForText("Meet someone");
  await page.type("What should they call you?", "Robin");
  await page.click("Start the story");
  await waitUntil("the story", () => page.evaluate("location.hash.startsWith('#/story/')"));
}

export async function sendMessage(page, ai, text, ...reply) {
  ai.next(reply);
  await page.type("Your message", text);
  await page.click("Send");
  await page.waitForText(reply.join(""));
}
