/**
 * Print a finished document (HTML with the paper size set) on a normal printer through the browser's print dialog.
 * The document is shown in a hidden frame, so the page the person is on is left alone.
 */
export function printDocumentHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    let done = false;
    const cleanup = () => { if (done) return; done = true; setTimeout(() => frame.remove(), 1000); resolve(); };
    frame.onload = () => {
      const w = frame.contentWindow;
      if (!w) { frame.remove(); reject(new Error("Could not open the print dialog.")); return; }
      w.addEventListener("afterprint", cleanup);
      setTimeout(() => { try { w.focus(); w.print(); } catch (e) { frame.remove(); reject(e as Error); return; } setTimeout(cleanup, 60_000); }, 150);
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}
/** A blob link to the document, for "open in a new tab" and for tests. */
export const documentUrl = (html: string) => URL.createObjectURL(new Blob([html], { type: "text/html" }));
