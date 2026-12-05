"use client";

import * as React from "react";
import Link from "next/link";
import { Database, Lightbulb } from "lucide-react";
import { parseBlocks, splitSuggestions, type Block, type Inline } from "@/lib/ai/format";
import type { AiSource } from "@/lib/api-client";
import { t, tx } from "@/lib/i18n";

function Inl({ parts }: { parts: Inline[] }) {
  return <>{parts.map((p, i) => (p.t === "bold" ? <strong key={i}>{p.v}</strong> : p.t === "code" ? <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{p.v}</code> : <React.Fragment key={i}>{p.v}</React.Fragment>))}</>;
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <div className="space-y-2">
      {blocks.map((b, i) => {
        switch (b.t) {
          case "p": return <p key={i} className="leading-relaxed"><Inl parts={b.inline} /></p>;
          case "h": return <p key={i} className="font-semibold"><Inl parts={b.inline} /></p>;
          case "ul": return <ul key={i} className="list-disc space-y-0.5 pl-5">{b.items.map((it, j) => <li key={j}><Inl parts={it} /></li>)}</ul>;
          case "ol": return <ol key={i} className="list-decimal space-y-0.5 pl-5">{b.items.map((it, j) => <li key={j}><Inl parts={it} /></li>)}</ol>;
          case "code": return <pre key={i} className="overflow-x-auto rounded bg-muted p-2 font-mono text-xs">{b.v}</pre>;
          case "table": return (
            <div key={i} className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead><tr>{b.head.map((h, j) => <th key={j} className="border-b px-2 py-1 text-left font-semibold"><Inl parts={h} /></th>)}</tr></thead>
                <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} className="border-b px-2 py-1 align-top"><Inl parts={c} /></td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
      })}
    </div>
  );
}

/** The answer, with advice set apart from statements of fact so nobody mistakes one for the other. */
export function Answer({ text }: { text: string }) {
  const segs = React.useMemo(() => splitSuggestions(text), [text]);
  return (
    <div className="space-y-2.5 text-[13px]">
      {segs.map((s, i) =>
        s.kind === "fact" ? <Blocks key={i} blocks={parseBlocks(s.text)} /> : (
          <div key={i} className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2" data-testid="ai-suggestion">
            <p className="mb-1 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-warning-text"><Lightbulb className="size-3" aria-hidden /> {t("Suggestion")}<span className="sr-only"> {t("from Stokka AI, not confirmed system data")}</span></p>
            <Blocks blocks={parseBlocks(s.text)} />
          </div>
        ))}
    </div>
  );
}

export function Sources({ sources, toolsUsed }: { sources: AiSource[]; toolsUsed: number }) {
  if (toolsUsed === 0) return <p className="mt-1.5 text-2xs text-muted-foreground">{t("No warehouse data was looked up for this answer.")}</p>;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="ai-sources">
      <span className="flex items-center gap-1 text-2xs font-medium text-muted-foreground"><Database className="size-3" aria-hidden /> {t("From your data")}</span>
      {sources.map((s) => (
        <Link key={`${s.type}|${s.label}`} href={`/${s.module}`} className="max-w-[16rem] truncate rounded-full border bg-surface px-2 py-0.5 text-2xs hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" title={`${s.type}: ${s.label}`}>{tx(s.label)}</Link>
      ))}
    </div>
  );
}
