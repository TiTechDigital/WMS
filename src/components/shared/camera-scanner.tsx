"use client";

import * as React from "react";
import { Camera, CameraOff } from "lucide-react";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cameraScanSupport, createDetector, runScanLoop } from "@/lib/scanner";
import { t as tr, tx } from "@/lib/i18n";

type State = { kind: "starting" } | { kind: "scanning" } | { kind: "error"; message: string };

/**
 * Scan barcodes with the device camera. Falls back to a clear message where the browser has no
 * BarcodeDetector or camera permission is denied, so the manual and wedge-scanner paths stay primary.
 */
export function CameraScanner({ open, onOpenChange, onScan, title = "Scan with camera" }: { open: boolean; onOpenChange: (v: boolean) => void; onScan: (value: string) => void; title?: string }) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const onScanRef = React.useRef(onScan);
  onScanRef.current = onScan;
  const [state, setState] = React.useState<State>({ kind: "starting" });

  React.useEffect(() => {
    if (!open) return;
    setState({ kind: "starting" });
    const support = cameraScanSupport();
    if (!support.ok) {
      setState({ kind: "error", message: support.reason });
      return;
    }
    const ctrl = new AbortController();
    let stream: MediaStream | undefined;

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (ctrl.signal.aborted) return stream.getTracks().forEach((t) => t.stop());
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setState({ kind: "scanning" });
        await runScanLoop({
          detector: createDetector(),
          source: video,
          signal: ctrl.signal,
          onValue: (v) => {
            onScanRef.current(v);
            onOpenChange(false);
          },
        });
      } catch (e) {
        if (ctrl.signal.aborted) return;
        const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
        const missing = e instanceof DOMException && e.name === "NotFoundError";
        setState({ kind: "error", message: denied ? "Camera permission was denied. Allow camera access in your browser settings and try again." : missing ? "No camera was found on this device." : "The camera could not be started." });
      }
    })();

    return () => {
      ctrl.abort();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{tx(title)}</DialogTitle>
          <DialogDescription>{tr("Hold a barcode inside the frame. It is read automatically.")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {state.kind === "error" ? (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-md border bg-subtle p-6 text-center text-[13px]">
              <CameraOff className="size-6 text-muted-foreground" aria-hidden />
              <p>{state.message}</p>
              <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
                {tr("Enter code manually")}
              </Button>
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-md bg-black">
              <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full object-cover" aria-label={tr("Camera preview")} />
              <div className="pointer-events-none absolute inset-8 rounded-md border-2 border-white/70" aria-hidden />
              <p role="status" className="absolute bottom-2 left-0 right-0 text-center text-xs text-white">
                {state.kind === "starting" ? tr("Starting camera…") : <><Camera className="mr-1 inline size-3.5" aria-hidden />{tr("Looking for a barcode…")}</>}
              </p>
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
