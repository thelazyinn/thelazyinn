import { configFromEnv, createDriveHelper } from "./_shared.js";

export function GET(request: Request): Response {
  const config = configFromEnv();
  if (!config) return new Response("Google Drive sign-in is not configured", { status: 503 });
  return createDriveHelper(config).callback(request);
}
