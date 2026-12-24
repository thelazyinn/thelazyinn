// Steps shared by the end-to-end checks.
import { waitUntil } from "./cdp.mjs";

export async function step(name, work) {
  const started = Date.now();
  await work();
  console.log(`✓ ${name} (${Date.now() - started} ms)`);
}

export async function firstStart(page, ai, key) {
  await page.waitForText("Connect an AI");
  await page.click("Custom address");
  await page.type("Name", "Test service");
  await page.type("Address", ai.url);
  await page.type("Key", key);
  await page.click("Connect");
  await page.click("Choose a model");
  await page.waitForText("Remembers about");
  await page.click("test-model");
  await page.waitForText("Meet someone");
  await page.type("What should they call you?", "Robin");
  // The AI first checks the character and the persona, and picks the story's settings. None of
  // these may take the first reply's answer.
  const asked = ai.requests.length;
  await page.click("Start the story");
  await waitUntil("the story", () => page.evaluate("location.hash.startsWith('#/story/')"));
  await waitUntil("the checks and the story's setup", () => ai.requests.length >= asked + 3);
}

export async function sendMessage(page, ai, text, ...reply) {
  ai.next(reply);
  await page.type("Your message", text);
  await page.click("Send");
  await page.waitForText(reply.join(""));
}
