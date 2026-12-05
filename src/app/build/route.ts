/** The id of the build being served. Handhelds compare it with the one they loaded, to know when to update. */
export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({ id: process.env.NEXT_PUBLIC_BUILD_ID ?? "" }, { headers: { "cache-control": "no-store" } });
}
