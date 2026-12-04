import { createApi, type Api } from "@/lib/api-client";
import { API_MODE } from "@/lib/api-mode";

/** One API client for the whole app, plus the bits of server state the store needs to address it. */
export const api: Api = createApi();
export const apiSession = {
  /** site code (e.g. "WH-ATL") → server site id, filled in by ApiSync after sign-in. */
  siteIds: new Map<string, string>(),
  /** Reload server state into the store; registered by ApiSync. */
  refresh: async (): Promise<void> => {},
};
export { API_MODE };

/** Actions already wired to the server. In API mode every other mutating action is refused rather than silently changing local-only data. */
export const CONNECTED_ACTIONS = new Set<string>(["setInventoryHold"]);
