"use client";

import * as React from "react";
import { toast } from "sonner";
import { Copy, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api-session";
import type { ApiError, TrackingLink } from "@/lib/api-client";
import { t } from "@/lib/i18n";

/** The link of one shipment for the end customer: copy it, email it, switch it off, or replace it. */
export function TrackingLinkButton({ siteId, shipmentId, number, disabled }: { siteId: string; shipmentId: string; number: string; disabled?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [link, setLink] = React.useState<TrackingLink | null>(null);
  const [email, setEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const fail = (e: unknown) => toast.error((e as ApiError).message ?? t("Something went wrong."));

  async function show() {
    setOpen(true); setLink(null);
    try {
      let l = await api.trackingLink(siteId, shipmentId);
      if (!l.url) l = await api.setTrackingLink(siteId, shipmentId, {}); // the first time: make it
      setLink(l); setEmail((p) => p || l.customerEmail || "");
    } catch (e) { fail(e); setOpen(false); }
  }
  async function change(b: { rotate?: boolean; enabled?: boolean }) {
    setBusy(true);
    try { setLink(await api.setTrackingLink(siteId, shipmentId, b)); toast.success(b.rotate ? t("New link made. The old one no longer works.") : t("Saved")); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function copy() {
    if (!link?.url) return;
    try { await navigator.clipboard.writeText(link.url); toast.success(t("Link copied")); } catch { toast.error(t("Copy it by hand: select the address and press Ctrl+C.")); }
  }
  async function send(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api.sendTrackingLink(siteId, shipmentId, email);
      if (r.sent) toast.success(t("Sent to {email}", { email })); else toast.warning(t("The email could not be sent. Copy the link and send it yourself."), { description: r.reason });
    } catch (e2) { fail(e2); } finally { setBusy(false); }
  }

  return (
    <>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => void show()} data-testid={`tracking-link-${number}`}><Link2 /> {t("Customer link")}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("Tracking link for {n}", { n: number })}</DialogTitle><DialogDescription>{t("Your customer opens it without an account and sees where the parcel is. No address or phone number is shown.")}</DialogDescription></DialogHeader>
          <DialogBody className="space-y-4">
            {!link ? <p className="text-sm text-muted-foreground">{t("Loading…")}</p> : (
              <>
                <div className="flex gap-2">
                  <Input readOnly value={link.url ?? ""} aria-label={t("Tracking link")} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} data-testid="tracking-link-url" />
                  <Button variant="outline" onClick={() => void copy()} disabled={!link.enabled}><Copy /> {t("Copy")}</Button>
                </div>
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>{t("Page is on")}<span className="block text-xs text-muted-foreground">{link.enabled ? t("Anyone with the link can open it.") : t("Switched off: the link shows a message and no data.")}</span></span>
                  <Switch checked={link.enabled} disabled={busy} onCheckedChange={(v) => void change({ enabled: v })} aria-label={t("Page is on")} />
                </label>
                <form onSubmit={send} className="flex flex-wrap items-end gap-2">
                  <label className="grow text-xs">{t("Email the link to the customer")}<Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1" /></label>
                  <Button type="submit" disabled={busy || !email}>{t("Send")}</Button>
                </form>
                <p className="text-xs text-muted-foreground">{link.subscribers ? t("{n} people get email updates.", { n: link.subscribers }) : t("Nobody has asked for email updates yet.")}</p>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={busy || !link} onClick={() => { if (window.confirm(t("Make a new link? The old one stops working."))) void change({ rotate: true }); }}>{t("Make a new link")}</Button>
            <Button onClick={() => setOpen(false)}>{t("Close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
