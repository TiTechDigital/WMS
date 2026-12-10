import Link from "next/link";
import { LogoMark, PRODUCT_NAME } from "@/components/layout/logo";
import { buttonVariants } from "@/components/ui/button";
import { AuthCta } from "./auth-cta";
import { MobileNav } from "./mobile-nav";
import { CONTACT, MAIN_SITE } from "@/lib/site-content";

const NAV = [
  { href: "/funzioni", label: "Funzioni" },
  { href: "/settori", label: "Per chi è" },
  { href: "/sicurezza", label: "Sicurezza" },
  { href: "/contatti", label: "Contatti" },
];

export function SiteShell({ children }: { children: React.ReactNode }) {
  return (
    <div lang="it" data-no-i18n className="min-h-dvh bg-background text-foreground">
      <a href="#contenuto" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">Vai al contenuto</a>
      <header className="sticky top-0 z-40 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold" aria-label={`${PRODUCT_NAME}, home`}>
            <LogoMark /> <span>{PRODUCT_NAME}</span>
          </Link>
          <nav aria-label="Principale" className="ml-4 hidden items-center gap-1 md:flex">
            {NAV.map((n) => <Link key={n.href} href={n.href} className="rounded-md px-3 py-1.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground">{n.label}</Link>)}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <AuthCta className="hidden sm:inline-flex" />
            <Link href="/contatti" className={buttonVariants({ size: "default" })}>Richiedi una prova</Link>
            <MobileNav items={NAV} />
          </div>
        </div>
      </header>
      <main id="contenuto">{children}</main>
      <footer className="border-t border-border bg-surface">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-sm sm:grid-cols-3 sm:px-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 font-semibold"><LogoMark className="size-6" /> {PRODUCT_NAME} WMS</div>
            <p className="text-muted-foreground">Il software di magazzino sviluppato a {CONTACT.city} da TiTech Digital.</p>
          </div>
          <div className="space-y-2">
            <p className="font-medium">Stokka</p>
            {NAV.map((n) => <Link key={n.href} href={n.href} className="block text-muted-foreground hover:text-foreground">{n.label}</Link>)}
            <Link href="/login" className="block text-muted-foreground hover:text-foreground">Accedi</Link>
          </div>
          <div className="space-y-2">
            <p className="font-medium">TiTech Digital · {CONTACT.city}</p>
            <a href={`mailto:${CONTACT.email}`} className="block text-muted-foreground hover:text-foreground">{CONTACT.email}</a>
            <a href={CONTACT.phoneHref} className="block text-muted-foreground hover:text-foreground">{CONTACT.phone}</a>
            <a href={`${MAIN_SITE}/stokka/wms-novara/`} className="block text-muted-foreground hover:text-foreground">WMS a Novara</a>
            <a href={`${MAIN_SITE}/blog/`} className="block text-muted-foreground hover:text-foreground">Guide sul magazzino</a>
          </div>
        </div>
        <p className="border-t border-border px-4 py-4 text-center text-xs text-muted-foreground">© 2026 TiTech Digital · P. IVA 02829190038</p>
      </footer>
    </div>
  );
}

export function PageHead({ eyebrow, title, lead, children }: { eyebrow: string; title: string; lead: string; children?: React.ReactNode }) {
  return (
    <section className="border-b border-border bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
        <p className="text-xs font-medium uppercase tracking-wide text-primary-text">{eyebrow}</p>
        <h1 className="mt-2 max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-4 max-w-2xl text-base text-muted-foreground">{lead}</p>
        {children ? <div className="mt-6 flex flex-wrap gap-3">{children}</div> : null}
      </div>
    </section>
  );
}

export function Block({ title, lead, children, id }: { title: string; lead?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h2>
      {lead ? <p className="mt-2 max-w-2xl text-muted-foreground">{lead}</p> : null}
      <div className="mt-6">{children}</div>
    </section>
  );
}

export function Cards({ items }: { items: { title: string; text: string }[] }) {
  return (
    <div className={`grid gap-4 sm:grid-cols-2 ${items.length % 4 === 0 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
      {items.map((i) => (
        <article key={i.title} className="rounded-lg border border-border bg-surface p-5 shadow-card">
          <h3 className="font-medium">{i.title}</h3>
          <p className="mt-1.5 text-sm text-muted-foreground">{i.text}</p>
        </article>
      ))}
    </div>
  );
}

export function Faq({ items }: { items: { q: string; a: string; href?: string; label?: string }[] }) {
  return (
    <div className="divide-y divide-border rounded-lg border border-border bg-surface">
      {items.map((f) => (
        <details key={f.q} className="group p-4">
          <summary className="cursor-pointer list-none font-medium marker:hidden">{f.q}</summary>
          <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
          {f.href ? <a href={`${MAIN_SITE}${f.href}`} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">{f.label ?? "Approfondisci"} →</a> : null}
        </details>
      ))}
    </div>
  );
}

export function CtaBand() {
  return (
    <section className="relative overflow-hidden bg-sidebar text-white">
      <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-72 w-[720px] -translate-x-1/2 rounded-full bg-primary/30 blur-3xl" />
      <div className="relative mx-auto flex max-w-6xl flex-col items-start gap-4 px-4 py-16 sm:px-6 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Mostraci il tuo magazzino</h2>
          <p className="mt-1 max-w-xl text-sm text-white/70">Dicci quanti articoli e quante ubicazioni hai e che gestionale usi. Prepariamo una prova con i tuoi dati.</p>
        </div>
        <Link href="/contatti" className={buttonVariants({ size: "lg" })}>Richiedi una prova</Link>
      </div>
    </section>
  );
}
