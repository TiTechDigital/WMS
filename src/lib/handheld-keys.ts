/** Rugged handhelds have programmable and function keys. These are the screens they open; Escape goes back to the menu. */
export const HANDHELD_KEYS: Record<string, string> = {
  F1: "/handheld", F2: "/handheld/receive", F3: "/handheld/putaway", F4: "/handheld/pick", F5: "/handheld/count", F6: "/handheld/move", F7: "/handheld/lookup",
};
export function hotkeyTarget(key: string, path: string): string | null {
  if (key === "Escape") return path === "/handheld" ? null : "/handheld";
  const to = HANDHELD_KEYS[key];
  return to && to !== path ? to : null;
}
