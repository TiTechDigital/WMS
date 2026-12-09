"use client";

import * as React from "react";
import { CloudUpload } from "lucide-react";
import { discard, retry, useQueue } from "@/lib/offline-queue";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/lib/i18n";

/** Shows how many changes are waiting to be sent, and lets someone see and drop one the server refused. */
export function QueueBadge() {
  const q = useQueue();
  const [open, setOpen] = React.useState(false);
  if (!q.length) return null;
  const failed = q.filter((c) => c.failed).length;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`flex h-10 items-center gap-1 rounded-lg border px-2 text-sm font-bold ${failed ? "border-danger text-danger-text" : "border-warning text-warning-text"}`} aria-label={t("{n} changes waiting to be sent", { n: q.length })} data-testid="queue-badge">
        <CloudUpload className="size-5" aria-hidden />{q.length}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{t("Waiting to be sent")}</DialogTitle>
            <DialogDescription>{t("These were done without a connection. They are sent in order when the network returns.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2">
            {q.map((c) => (
              <div key={c.id} className="rounded-md border p-2 text-xs">
                <p className="font-mono break-all">{c.method} {c.path.replace(/^\/sites\/[^/]+/, "")}</p>
                {c.failed && <p className="mt-1 text-danger-text">{c.failed} <button type="button" className="underline" onClick={() => retry(c.id)}>{t("Try again")}</button> <button type="button" className="underline" onClick={() => discard(c.id)}>{t("Discard")}</button></p>}
              </div>
            ))}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
