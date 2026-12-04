/** True when the app talks to the real backend (NEXT_PUBLIC_API_MODE=1). Otherwise it runs on the in-browser demo data. */
export const API_MODE = process.env.NEXT_PUBLIC_API_MODE === "1";
