/**
 * OpenAI's app directory proves we own this domain by reading a token here, as plain text.
 * The token is not a secret (OpenAI shows it in the dashboard); it lives in OPENAI_APPS_CHALLENGE on Vercel.
 */
export const dynamic = "force-dynamic";

export function GET() {
  const token = (process.env.OPENAI_APPS_CHALLENGE ?? "").trim();
  if (!token) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(token, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
