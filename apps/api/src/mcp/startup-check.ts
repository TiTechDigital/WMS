/**
 * The connector's sign-in documents must carry the full public address (Claude cannot follow a relative one). If MCP_PUBLIC_URL is not set it
 * falls back to APP_URL, the address of the web app; in production the result must be https, otherwise the server refuses to start.
 */
export function resolveMcpPublicUrl(cfg: { mcpEnabled: boolean; mcpPublicUrl: string; appUrl: string }, production: boolean): { url: string; usedFallback: boolean } {
  if (!cfg.mcpEnabled) return { url: cfg.mcpPublicUrl, usedFallback: false };
  const usedFallback = !cfg.mcpPublicUrl;
  const url = (cfg.mcpPublicUrl || cfg.appUrl).replace(/\/+$/, "");
  if (production && !/^https:\/\/[^/\s]+$/.test(url)) {
    throw new Error("MCP_ENABLED is on, but the public address is not a plain https address (set MCP_PUBLIC_URL, for example https://wms.example.com).");
  }
  return { url, usedFallback };
}
