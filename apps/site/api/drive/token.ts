import { configFromEnv, createDriveHelper } from "./_shared.js";

export function OPTIONS(request: Request): Response {
  const config = configFromEnv();
  return createDriveHelper(config ?? { clientId: "", clientSecret: "" }).options(request);
}

export async function POST(request: Request): Promise<Response> {
  const config = configFromEnv();
  if (!config) {
    return new Response(JSON.stringify({ error: "not_configured" }), {
      status: 503,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  return createDriveHelper(config).token(request);
}
