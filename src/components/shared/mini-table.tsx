import * as React from "react";
import { cn } from "@/lib/utils";
import { t, tx } from "@/lib/i18n";

/** Small accessible table for short lists inside cards (the DataTable is for long, searchable ones). */
export function MiniTable({ caption, head, children, className }: { caption: string; head: (string | { label: string; right?: boolean })[]; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto rounded-lg border bg-surface shadow-card", className)}>
      <table className="w-full text-[13px]">
        <caption className="sr-only">{tx(caption)}</caption>
        <thead className="bg-subtle text-left text-2xs uppercase tracking-wider text-muted-foreground">
          <tr>
            {head.map((h) => {
              const o = typeof h === "string" ? { label: h, right: false } : h;
              return <th key={o.label} scope="col" className={cn("px-3 py-2 font-medium", o.right && "text-right")}>{tx(o.label)}</th>;
            })}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-t">{children}</tbody>
      </table>
    </div>
  );
}

export function Kpis({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border shadow-card md:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="bg-surface px-4 py-3">
          <div className="text-2xs text-muted-foreground">{tx(k)}</div>
          <div className="mt-0.5 text-lg font-semibold tabular">{v}</div>
        </div>
      ))}
    </div>
  );
}
