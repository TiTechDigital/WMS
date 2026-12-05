"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { ArrowUp, ClipboardCheck, History, Loader2, MessageSquarePlus, Settings2, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { api, apiSession } from "@/lib/api-session";
import { ApiError, type AiActionRow, type AiEvent, type AiSource, type AiStatus } from "@/lib/api-client";
import { suggestionsFor, toolLabel } from "@/lib/ai/suggestions";
import { useWms } from "@/store/wms-store";
import { useHotkey } from "@/hooks/use-hotkey";
import { useAiEntity } from "./ai-context";
import { Answer, Sources } from "./ai-message";
import { ActionCard } from "./ai-action-card";
import { t, tx } from "@/lib/i18n";

interface Msg { key: string; role: "user" | "assistant"; text: string; sources: AiSource[]; toolsUsed: number; actionIds: string[]; error?: string; pending?: boolean }
type View = "chat" | "history" | "settings" | "approvals";

const ERRORS: Record<string, string> = {
  rate_limited: "You're sending messages too quickly. Wait a moment and try again.",
  budget_exceeded: "Today's assistant allowance for your company is used up. It resets tomorrow; an Admin can raise it.",
  ai_disabled: "The assistant isn't switched on for your company.",
  ai_unavailable: "The assistant isn't available right now.",
};

export function AiAssistant() {
  const { warehouse } = useWms();
  const pathname = usePathname();
  const entity = useAiEntity();
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<View>("chat");
  const [status, setStatus] = React.useState<AiStatus | null>(null);
  const [msgs, setMsgs] = React.useState<Msg[]>([]);
  const [actions, setActions] = React.useState<Record<string, AiActionRow>>({});
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [convId, setConvId] = React.useState<string | undefined>();
  const [input, setInput] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [tool, setTool] = React.useState<string | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const endRef = React.useRef<HTMLDivElement>(null);

  const loadStatus = React.useCallback(() => api.aiStatus().then(setStatus).catch(() => setStatus(null)), []);
  React.useEffect(() => { void loadStatus(); }, [loadStatus]);
  useHotkey("j", () => setOpen((v) => !v), { meta: true });
  React.useEffect(() => {
    if (!open) return;
    void loadStatus();
    inputRef.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, loadStatus]);
  React.useEffect(() => { endRef.current?.scrollIntoView?.({ block: "end" }); }, [msgs, actions]);

  if (!status?.available) return null;

  const patchLast = (f: (m: Msg) => Msg) => setMsgs((all) => all.map((m, i) => (i === all.length - 1 ? f(m) : m)));

  async function reloadConversation(id: string) {
    const c = await api.aiConversation(id);
    setActions(Object.fromEntries(c.actions.map((a) => [a.id, a])));
    return c;
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || running) return;
    setInput("");
    setRunning(true);
    setTool(null);
    const ctl = new AbortController();
    abort.current = ctl;
    setMsgs((m) => [...m, { key: `u${Date.now()}`, role: "user", text: message, sources: [], toolsUsed: 0, actionIds: [] }, { key: `a${Date.now()}`, role: "assistant", text: "", sources: [], toolsUsed: 0, actionIds: [], pending: true }]);
    let cid = convId;
    const onEvent = (e: AiEvent) => {
      if (e.event === "meta") { cid = e.data.conversationId; setConvId(cid); }
      else if (e.event === "delta") patchLast((m) => ({ ...m, text: m.text + e.data.text }));
      else if (e.event === "tool") setTool(e.data.status === "running" ? e.data.name : null);
      else if (e.event === "action") patchLast((m) => ({ ...m, actionIds: [...m.actionIds, e.data.id] }));
      else if (e.event === "sources") patchLast((m) => ({ ...m, sources: e.data.sources, toolsUsed: e.data.toolsUsed }));
      else if (e.event === "error") patchLast((m) => ({ ...m, error: ERRORS[e.data.code] ?? e.data.message }));
    };
    try {
      await api.aiChat({ conversationId: convId, message, siteId: apiSession.siteIds.get(warehouse.id), path: pathname, context: entity ?? undefined }, onEvent, ctl.signal);
      if (cid) await reloadConversation(cid).catch(() => {});
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        const msg = err instanceof ApiError ? (ERRORS[err.code] ?? err.message) : "Couldn't reach the assistant. Check your connection and try again.";
        patchLast((m) => ({ ...m, error: msg }));
      }
    } finally {
      patchLast((m) => ({ ...m, pending: false }));
      setRunning(false);
      setTool(null);
      void loadStatus();
    }
  }

  async function decide(a: AiActionRow, confirm: boolean) {
    setBusyAction(a.id);
    try {
      if (confirm) {
        const r = await api.aiConfirm(a.id);
        if (r.status === "executed") { await apiSession.refresh(); toast.success(t("Done — recorded in the audit log")); }
        else toast.success(t("Sent to an Admin for approval"));
      }
      else await api.aiCancel(a.id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t("That didn't go through. Nothing was changed."));
    } finally {
      if (convId) await reloadConversation(convId).catch(() => {});
      setBusyAction(null);
    }
  }

  function newChat() { abort.current?.abort(); setMsgs([]); setActions({}); setConvId(undefined); setView("chat"); setRunning(false); }

  async function openConversation(id: string) {
    const c = await reloadConversation(id);
    setConvId(id);
    setMsgs(c.messages.map((m) => ({ key: `m${m.id}`, role: m.role, text: m.content, sources: m.sources, toolsUsed: m.tools.length, actionIds: [] })));
    setView("chat");
  }

  const suggestions = suggestionsFor(pathname, entity?.kind ?? null);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? t("Close Stokka AI") : t("Open Stokka AI")}
        aria-expanded={open}
        className="fixed bottom-4 right-4 z-40 flex h-11 items-center gap-2 rounded-full bg-primary px-4 text-[13px] font-medium text-white shadow-lg transition hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 print:hidden"
        data-testid="ai-launcher"
      >
        <Sparkles className="size-4" aria-hidden /> {t("Ask Stokka AI")}
      </button>

      {open && (
        <section role="dialog" aria-label={t("Stokka AI assistant")} data-testid="ai-panel" className="fixed inset-x-2 bottom-2 z-50 flex max-h-[calc(100vh-1rem)] flex-col overflow-hidden rounded-xl border bg-surface shadow-2xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:h-[640px] sm:w-[420px] print:hidden">
          <header className="flex items-center gap-2 border-b px-3 py-2.5">
            <Sparkles className="size-4 text-primary" aria-hidden />
            <h2 className="flex-1 text-sm font-semibold">{t("Stokka AI")}</h2>
            <Button variant="ghost" size="icon" aria-label={t("New chat")} title={t("New chat")} onClick={newChat}><MessageSquarePlus className="size-4" /></Button>
            <Button variant="ghost" size="icon" aria-label={t("History")} title={t("History")} onClick={() => setView(view === "history" ? "chat" : "history")}><History className="size-4" /></Button>
            {status.canManage && (
              <Button variant="ghost" size="icon" className="relative" aria-label={t("Approvals{v0}", { v0: status.pendingApprovals ? `, ${status.pendingApprovals} waiting` : "" })} title={t("Approvals")} onClick={() => setView(view === "approvals" ? "chat" : "approvals")}>
                <ClipboardCheck className="size-4" />
                {status.pendingApprovals > 0 && <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-destructive text-[10px] font-semibold text-white" data-testid="ai-approvals-count">{status.pendingApprovals}</span>}
              </Button>
            )}
            {status.canManage && <Button variant="ghost" size="icon" aria-label={t("Assistant settings")} title={t("Settings")} onClick={() => setView(view === "settings" ? "chat" : "settings")}><Settings2 className="size-4" /></Button>}
            <Button variant="ghost" size="icon" aria-label={t("Close")} onClick={() => setOpen(false)}><X className="size-4" /></Button>
          </header>

          {view === "history" && <History_ onOpen={openConversation} />}
          {view === "approvals" && <ApprovalsPane onChanged={() => { void loadStatus(); }} />}
          {view === "settings" && <SettingsPane status={status} onChanged={loadStatus} />}
          {view === "chat" && !status.enabled && (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-[13px]">
              <Sparkles className="size-6 text-muted-foreground" aria-hidden />
              <p className="font-medium">{t("Stokka AI is off for your company")}</p>
              <p className="text-muted-foreground">{status.canManage ? t("Questions are sent to our AI provider (Groq) together with the warehouse data needed to answer them. Switch it on in the settings (gear icon) when you're ready.") : t("Ask an Admin to switch it on.")}</p>
            </div>
          )}
          {view === "chat" && status.enabled && (
            <>
              <div className="flex-1 space-y-4 overflow-y-auto px-3 py-3" aria-live="polite" data-testid="ai-messages">
                {msgs.length === 0 && (
                  <div className="space-y-3">
                    <p className="text-[13px] text-muted-foreground">{t("Ask about stock, orders, movements or what to do next. I only see what your role allows, and I never change anything without your confirmation.")}</p>
                    <div className="flex flex-col gap-1.5">
                      {suggestions.map((s) => <button key={s} type="button" onClick={() => void send(s)} className="rounded-lg border bg-subtle px-3 py-2 text-left text-[13px] hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{s}</button>)}
                    </div>
                  </div>
                )}
                {msgs.map((m) => m.role === "user" ? (
                  <div key={m.key} className="ml-8 rounded-lg bg-primary/10 px-3 py-2 text-[13px]" data-testid="ai-user-msg">{tx(m.text)}</div>
                ) : (
                  <div key={m.key} className="space-y-2" data-testid="ai-answer">
                    {m.text ? <Answer text={m.text} /> : m.pending && !m.error ? <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="size-3.5 animate-spin" aria-hidden />{tool ? toolLabel(tool) : t("Thinking")}…</p> : null}
                    {m.pending && m.text && tool && <p className="flex items-center gap-2 text-2xs text-muted-foreground"><Loader2 className="size-3 animate-spin" aria-hidden />{toolLabel(tool)}…</p>}
                    {m.error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[13px] text-destructive">{m.error}</p>}
                    {!m.pending && m.text && <Sources sources={m.sources} toolsUsed={m.toolsUsed} />}
                    {m.actionIds.map((id) => actions[id] ? <ActionCard key={id} action={actions[id]} isAdmin={status.canManage} busy={busyAction === id} onConfirm={() => void decide(actions[id], true)} onCancel={() => void decide(actions[id], false)} /> : null)}
                  </div>
                ))}
                <div ref={endRef} />
              </div>
              <form onSubmit={(e) => { e.preventDefault(); void send(input); }} className="border-t p-2.5">
                {msgs.length > 0 && !running && <div className="mb-2 flex gap-1.5 overflow-x-auto">{suggestions.slice(0, 2).map((s) => <button key={s} type="button" onClick={() => void send(s)} className="shrink-0 rounded-full border px-2.5 py-1 text-2xs hover:bg-accent">{s}</button>)}</div>}
                <div className="flex items-end gap-2">
                  <textarea
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }}
                    maxLength={2000}
                    rows={1}
                    aria-label={t("Message Stokka AI")}
                    placeholder={t("Ask about your warehouse…")}
                    className="max-h-28 min-h-9 flex-1 resize-none rounded-md border bg-surface px-3 py-2 text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  />
                  {running
                    ? <Button type="button" size="sm" variant="outline" onClick={() => abort.current?.abort()}>{t("Stop")}</Button>
                    : <Button type="submit" size="icon" aria-label={t("Send")} disabled={!input.trim()}><ArrowUp className="size-4" /></Button>}
                </div>
                <p className="mt-1.5 text-2xs text-muted-foreground">{t("AI can make mistakes. Check important numbers in the linked screens.")}</p>
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}

function History_({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = React.useState<{ id: string; title: string; updatedAt: string }[] | null>(null);
  const load = React.useCallback(() => api.aiConversations().then((r) => setList(r.conversations)).catch(() => setList([])), []);
  React.useEffect(() => { void load(); }, [load]);
  return (
    <div className="flex-1 overflow-y-auto p-3" data-testid="ai-history">
      {list === null ? <p className="text-[13px] text-muted-foreground">{t("Loading…")}</p> : list.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("No conversations yet. Only you can see your conversations.")}</p> : (
        <ul className="space-y-1">
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-1">
              <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span className="block truncate font-medium">{tx(c.title)}</span>
                <span className="text-2xs text-muted-foreground">{new Date(c.updatedAt).toLocaleString()}</span>
              </button>
              <Button variant="ghost" size="icon" aria-label={t("Delete conversation {title}", { title: c.title })} onClick={() => api.aiDeleteConversation(c.id).then(load).catch(() => toast.error(t("Couldn't delete")))}><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ApprovalsPane({ onChanged }: { onChanged: () => void }) {
  const [list, setList] = React.useState<Awaited<ReturnType<typeof api.aiApprovals>>["approvals"] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const load = React.useCallback(() => api.aiApprovals().then((r) => setList(r.approvals)).catch(() => setList([])), []);
  React.useEffect(() => { void load(); }, [load]);
  async function decide(id: string, approve: boolean) {
    setBusy(id);
    try {
      if (approve) { await api.aiApprove(id); await apiSession.refresh(); toast.success(t("Approved and made — recorded in the audit log")); }
      else { await api.aiReject(id); toast.success(t("Declined. Nothing was changed.")); }
    } catch (err) { toast.error(err instanceof ApiError ? err.message : t("That didn't go through. Nothing was changed.")); }
    finally { setBusy(null); await load(); onChanged(); }
  }
  return (
    <div className="flex-1 space-y-3 overflow-y-auto p-3" data-testid="ai-approvals">
      <p className="text-xs text-muted-foreground">{t("Changes that people asked Stokka AI to prepare. Nothing happens until you approve it.")}</p>
      {list === null ? <p className="text-[13px] text-muted-foreground">{t("Loading…")}</p> : list.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("Nothing is waiting for approval.")}</p> : list.map((a) => (
        <div key={a.id} data-testid="ai-approval">
          <p className="mb-1 text-2xs text-muted-foreground">{t("Requested by")} {a.requestedBy} · {a.site} · {new Date(a.submittedAt).toLocaleString()}</p>
          <ActionCard action={{ id: a.id, kind: a.kind, summary: a.summary, preview: a.preview, status: "proposed", result: null, error: null, createdAt: a.submittedAt }} busy={busy === a.id} isAdmin approveLabel={t("Approve")} cancelLabel={t("Decline")} onConfirm={() => void decide(a.id, true)} onCancel={() => void decide(a.id, false)} />
        </div>
      ))}
    </div>
  );
}

function SettingsPane({ status, onChanged }: { status: AiStatus; onChanged: () => void }) {
  const [usage, setUsage] = React.useState<Awaited<ReturnType<typeof api.aiUsage>> | null>(null);
  React.useEffect(() => { api.aiUsage().then(setUsage).catch(() => setUsage(null)); }, [status.usedToday]);
  const save = (b: Parameters<typeof api.aiSettings>[0]) => api.aiSettings(b).then(onChanged).catch((e) => toast.error(e instanceof ApiError ? e.message : t("Couldn't save")));
  const total = usage?.days.reduce((s, d) => s + d.inputTokens + d.outputTokens, 0) ?? 0;
  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-3 text-[13px]" data-testid="ai-settings">
      <label className="flex items-center justify-between gap-3">
        <span><span className="block font-medium">{t("Enable Stokka AI for this company")}</span><span className="text-xs text-muted-foreground">{t("Questions and the warehouse data needed to answer them are sent to Groq. Each person still only gets what their role allows.")}</span></span>
        <Switch checked={status.enabled} onCheckedChange={(v) => void save({ enabled: v })} aria-label={t("Enable Stokka AI")} />
      </label>
      <label className="block">
        <span className="mb-1 block font-medium">{t("Model")}</span>
        <select className="h-9 w-full rounded-md border bg-surface px-2" value={status.model} onChange={(e) => void save({ model: e.target.value })} aria-label={t("Model")}>
          {status.models.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      <div>
        <p className="font-medium">{t("Today")}</p>
        <p className="text-xs text-muted-foreground">{status.usedToday.toLocaleString()} {t("of")} {status.dailyTokenBudget.toLocaleString()} {t("tokens used")}</p>
      </div>
      {usage && (
        <div>
          <p className="font-medium">{t("Last days ·")} {total.toLocaleString()} {t("tokens")}</p>
          <ul className="mt-1 space-y-0.5 text-xs">{usage.days.slice(0, 7).map((d) => <li key={d.day} className="flex justify-between"><span>{d.day}</span><span className="text-muted-foreground">{d.messages} {t("msgs ·")} {(d.inputTokens + d.outputTokens).toLocaleString()} {t("tok")}{d.costUsd != null ? ` · ≈$${d.costUsd.toFixed(3)}` : ""}</span></li>)}</ul>
          <p className="mt-1 text-2xs text-muted-foreground">{tx(usage.note)}</p>
        </div>
      )}
    </div>
  );
}
