import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";

const api = vi.hoisted(() => ({ publicTrack: vi.fn(), publicTrackSubscribe: vi.fn(), publicTrackUnsubscribe: vi.fn() }));
vi.mock("@/lib/api-session", () => ({ api, API_MODE: true }));
import { PublicTrackingPage } from "@/components/modules/tracking/public-tracking";

const base = {
  company: "Acme Srl", number: "SHP-1", order: "SO-9", carrier: "UPS", service: "Ground", voided: false, status: "in_transit", createdAt: "2030-01-01T10:00:00Z", checkedAt: "2030-01-02T10:00:00Z",
  estimatedDelivery: "2030-01-04", deliveredAt: null, destination: { city: "Torino", country: "IT" },
  parcels: [{ seq: 1, tracking: "1Z999", url: "https://carrier.example/1Z999" }],
  events: [{ tracking: "1Z999", status: "in_transit", description: "Departed hub", location: "Milano", occurredAt: "2030-01-02T09:00:00Z" }], canFollow: true,
};

describe("customer tracking page", () => {
  it("shows the state, the town, the parcel and the history, and nothing about the recipient", async () => {
    api.publicTrack.mockResolvedValue(base);
    const { container } = render(<PublicTrackingPage token="id.secret" />);
    expect((await screen.findByTestId("track-status")).textContent).toBe("On its way");
    expect(screen.getByText(/Acme Srl/)).toBeTruthy();
    expect(screen.getByText(/Torino, IT/)).toBeTruthy();
    expect(screen.getByText("Departed hub")).toBeTruthy();
    expect((screen.getByText(/Open on the carrier/) as HTMLAnchorElement).rel).toContain("noopener");
    expect(container.textContent).not.toMatch(/@|\+39|Via /);
  });

  it("subscribes an email, and says so", async () => {
    api.publicTrack.mockResolvedValue(base);
    api.publicTrackSubscribe.mockResolvedValue({ subscribed: true });
    render(<PublicTrackingPage token="id.secret" />);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "a@b.it" } });
    fireEvent.click(screen.getByRole("button", { name: "Notify me" }));
    await waitFor(() => expect(api.publicTrackSubscribe).toHaveBeenCalledWith("id.secret", "a@b.it"));
    expect(await screen.findByTestId("track-subscribed")).toBeTruthy();
  });

  it("offers no email form once delivered, and says when it arrived", async () => {
    api.publicTrack.mockResolvedValue({ ...base, status: "delivered", canFollow: false, deliveredAt: "2030-01-03T12:00:00Z", estimatedDelivery: null });
    render(<PublicTrackingPage token="id.secret" />);
    expect((await screen.findByTestId("track-status")).textContent).toBe("Delivered");
    expect(screen.queryByRole("button", { name: "Notify me" })).toBeNull();
  });

  it("explains a cancelled shipment and a bad link instead of showing data", async () => {
    api.publicTrack.mockResolvedValueOnce({ ...base, voided: true, status: "voided", canFollow: false, estimatedDelivery: null });
    const a = render(<PublicTrackingPage token="id.secret" />);
    expect(await screen.findByText(/This shipment was cancelled/)).toBeTruthy();
    a.unmount();
    api.publicTrack.mockRejectedValueOnce({ message: "This tracking link is not valid." });
    render(<PublicTrackingPage token="bad" />);
    expect((await screen.findByTestId("track-state")).textContent).toContain("not valid");
  });
});
