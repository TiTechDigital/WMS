import * as React from "react";
import { Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { tx } from "@/lib/i18n";

export function EmptyState({ icon: Icon = Inbox, title, description, action, className }: { icon?: React.ElementType; title: string; description?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      <span className="mb-3 flex size-10 items-center justify-center rounded-lg border bg-subtle text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <div className="text-[13px] font-medium">{tx(title)}</div>
      {description && <p className="mt-1 max-w-sm text-xs text-muted-foreground">{tx(description)}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
