import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";

const api = vi.hoisted(() => ({
  apiKeys: vi.fn(), createApiKey: vi.fn(), revokeApiKey: vi.fn(), sites: vi.fn(),
  ediPartners: vi.fn(), ediXrefs: vi.fn(), ediMessages: vi.fn(), ediMessage: vi.fn(), uploadEdi: vi.fn(), saveEdiPartner: vi.fn(), deleteEdiPartner: vi.fn(),
}));
vi.mock("@/lib/api-session", () => ({ api, API_MODE: true }));
vi.mock("@/store/auth", () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { ApiKeysCard } from "@/components/modules/settings/api-keys-card";
import { EdiCard } from "@/components/modules/settings/edi-card";

describe("API keys card", () => {
  it("lists keys by prefix, creates one and shows the secret once", async () => {
    api.apiKeys.mockResolvedValue({ keys: [{ id: "1", name: "ERP", prefix: "stk_live_abcd", scopes: ["orders:read"], siteId: null, expiresAt: null, lastUsedAt: null, revokedAt: null, createdAt: "2026-01-01T00:00:00Z" }], scopes: ["orders:read", "orders:write"] });
    api.sites.mockResolvedValue({ sites: [{ id: "s1", code: "ATL", name: "Atlanta" }] });
    api.createApiKey.mockResolvedValue({ id: "2", key: "stk_live_SECRET", prefix: "stk_live_SECR" });
    render(<ApiKeysCard />);
    expect(await screen.findByText("ERP")).toBeTruthy();
    expect(screen.getByText("stk_live_abcd…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /New key/ }));
    fireEvent.change(await screen.findByPlaceholderText("Customer ERP"), { target: { value: "Shop" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    await waitFor(() => expect(api.createApiKey).toHaveBeenCalledWith(expect.objectContaining({ name: "Shop", siteId: null })));
    expect((await screen.findByTestId("api-key-secret") as HTMLInputElement).value).toBe("stk_live_SECRET");
  });
});

describe("EDI card", () => {
  it("lists partners and messages, and shows the raw message", async () => {
    api.ediPartners.mockResolvedValue({ partners: [{ id: "p1", name: "BigRetail", partnerId: "111", partnerQualifier: "14", ourId: "222", ourQualifier: "14", siteId: "s1", customer: "", sendDesadv: true, sendOrdrsp: false, sendInvoic: false, sendContrl: false, active: true, transport: "sftp", config: {}, profile: {}, partnerCert: null, ourCert: null, hasSecrets: false }] });
    api.ediMessages.mockResolvedValue({ messages: [{ id: "m1", partner: "BigRetail", direction: "in", type: "ORDERS", reference: "R1#1", status: "error", orderNumber: null, error: "No product with GTIN 1", createdAt: "2026-01-01T00:00:00Z" }] });
    api.sites.mockResolvedValue({ sites: [{ id: "s1", code: "ATL", name: "Atlanta" }] });
    api.ediXrefs.mockResolvedValue({ xrefs: [] });
    api.ediMessage.mockResolvedValue({ id: "m1", raw: "UNB+UNOC:3'", error: null });
    render(<EdiCard />);
    expect((await screen.findAllByText("BigRetail")).length).toBe(2);
    expect(screen.getByText(/No product with GTIN 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(await screen.findByText("UNB+UNOC:3'")).toBeTruthy();
  });
});
