"use client";

import * as React from "react";
import { API_MODE } from "@/lib/api-mode";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";
import { formatBytes, MAX_DOC_BYTES } from "@/lib/domain/documents";
import type { StoredDocument } from "@/types";

const KINDS: StoredDocument["kind"][] = ["BOL", "POD", "Invoice", "Certificate", "Photo", "Other"];

export function DocumentsView() {
  const { warehouse, documents, actions } = useWms();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [kind, setKind] = React.useState<StoredDocument["kind"]>("POD");
  const [ref, setRef] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [error, setError] = React.useState("");
  const [q, setQ] = React.useState("");
  const input = React.useRef<HTMLInputElement>(null);

  const upload = (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) { setError("Choose a file first."); return; }
    const err = actions.addDocument(file, kind, ref) as string | null | undefined;
    if (err) { setError(err); return; }
    setError(""); setFile(null); setRef("");
    if (input.current) input.current.value = "";
    toast.success("Document uploaded");
  };
  const rows = documents.filter((d) => q === "" || `${d.name} ${d.ref} ${d.kind}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-4">
      <PageHeader title="Documents" description={`Proof of delivery, certificates, photos and paperwork linked to orders and receipts · ${warehouse.name}`} />
      {!API_MODE && <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">Files are kept in this browser session only. Permanent storage arrives with the backend.</p>}
      <Kpis items={[["Documents", documents.length], ["Total size", formatBytes(documents.reduce((t, d) => t + d.size, 0))], ["PODs", documents.filter((d) => d.kind === "POD").length], ["Certificates", documents.filter((d) => d.kind === "Certificate").length]]} />
      <form onSubmit={upload} aria-label="Upload document" className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-4 shadow-card">
        <label className="text-xs">File<input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg,.csv,.txt" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(""); }} className="mt-1 block text-sm" /></label>
        <label className="text-xs">Type
          <select value={kind} onChange={(e) => setKind(e.target.value as StoredDocument["kind"])} className="mt-1 block h-9 rounded-md border bg-surface px-2 text-sm">{KINDS.map((k) => <option key={k}>{k}</option>)}</select>
        </label>
        <label className="text-xs">Linked to (order, ASN, return…)<Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="SO-104790" className="mt-1 w-44" /></label>
        <Button type="submit" disabled={!can("doc.upload")}>Upload</Button>
        <p className="w-full text-xs text-muted-foreground">PDF, PNG, JPG, CSV or TXT up to {MAX_DOC_BYTES / 1024 / 1024} MB.</p>
        {error && <p role="alert" className="w-full text-sm text-danger-text">{error}</p>}
      </form>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, link or type" aria-label="Filter documents" className="max-w-xs" />
      {rows.length === 0 ? <EmptyState title="No documents" description="Upload a file to attach it to an order or receipt." /> : (
        <MiniTable caption="Documents" head={["ID", "Name", "Type", "Linked to", { label: "Size", right: true }, "Uploaded", { label: "Actions", right: true }]}>
          {rows.map((d) => (
            <tr key={d.id}>
              <td className="px-3 py-2 font-mono">{d.id}</td>
              <td className="px-3 py-2">{d.name}</td>
              <td className="px-3 py-2">{d.kind}</td>
              <td className="px-3 py-2 font-mono">{d.ref || "—"}</td>
              <td className="px-3 py-2 text-right tabular">{formatBytes(d.size)}</td>
              <td className="px-3 py-2">{d.uploadedBy} · {formatDateTime(d.createdAt)}</td>
              <td className="px-3 py-2 text-right">
                <span className="inline-flex gap-1">
                  <a href={d.url} download={d.name} className="inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium hover:bg-subtle" aria-label={`Download ${d.name}`}>Download</a>
                  <Button size="sm" variant="outline" disabled={!can("doc.delete")} onClick={() => confirm({ title: `Delete ${d.name}?`, description: "The file is removed from this session.", confirmLabel: "Delete", tone: "danger", onConfirm: () => actions.deleteDocument(d.id) })} aria-label={`Delete ${d.name}`}>Delete</Button>
                </span>
              </td>
            </tr>
          ))}
        </MiniTable>
      )}
      {dialog}
    </div>
  );
}
