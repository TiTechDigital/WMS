/**
 * Whether a handheld may be reopened from its own saved copy when the server cannot be reached.
 * Only the handheld screens, only for the account that was signed in there, and only for a limited time after the last
 * contact with the server (default 72 hours, set NEXT_PUBLIC_OFFLINE_MAX_HOURS; 0 turns it off). The copy is deleted at sign-out.
 */
export const offlineMaxMs = (hours = process.env.NEXT_PUBLIC_OFFLINE_MAX_HOURS) => {
  const h = hours === undefined || hours === "" ? 72 : Number(hours);
  return Number.isFinite(h) && h > 0 ? h * 3600_000 : 0;
};
export function offlineSessionAllowed(savedAt: string, pathname: string, now = Date.now(), max = offlineMaxMs()): boolean {
  if (!max || !pathname.startsWith("/handheld")) return false;
  const at = Date.parse(savedAt);
  return Number.isFinite(at) && now - at <= max && now >= at - 5 * 60_000;
}
