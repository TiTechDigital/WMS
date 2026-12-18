import Link from "next/link";
import { LogoMark, PRODUCT_NAME } from "@/components/layout/logo";
import { buttonVariants } from "@/components/ui/button";
import { AuthCta } from "./auth-cta";
import { MobileNav } from "./mobile-nav";
import { APP_URL, CONTACT, GUIDES, MAIN_SITE } from "@/lib/site-content";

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
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 text-sm sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 font-semibold"><LogoMark className="size-6" /> {PRODUCT_NAME} WMS</div>
            <p className="text-muted-foreground">Il software di magazzino sviluppato a {CONTACT.city} da TiTech Digital.</p>
          </div>
          <div className="space-y-2">
            <p className="font-medium">Stokka</p>
            {NAV.map((n) => <Link key={n.href} href={n.href} className="block text-muted-foreground hover:text-foreground">{n.label}</Link>)}
            <a href={`${APP_URL}/login`} className="block text-muted-foreground hover:text-foreground">Accedi</a>
          </div>
          <div className="space-y-2">
            <p className="font-medium">Guide</p>
            {GUIDES.map(([href, label]) => <a key={href} href={`${MAIN_SITE}${href}`} className="block text-muted-foreground hover:text-foreground">{label}</a>)}
          </div>
          <div className="space-y-2">
            <p className="font-medium">TiTech Digital · {CONTACT.city}</p>
            <a href={`mailto:${CONTACT.email}`} className="block text-muted-foreground hover:text-foreground">{CONTACT.email}</a>
            <a href={CONTACT.phoneHref} className="block text-muted-foreground hover:text-foreground">{CONTACT.phone}</a>
            <a href={`${MAIN_SITE}/blog/`} className="block text-muted-foreground hover:text-foreground">Tutte le guide</a>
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
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <p className="text-sm text-muted-foreground">{eyebrow}</p>
        <h1 className="mt-3 max-w-3xl text-balance text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-6xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted-foreground">{lead}</p>
        {children ? <div className="mt-8 flex flex-wrap gap-3">{children}</div> : null}
      </div>
    </section>
  );
}

export function Block({ title, lead, children, id }: { title: string; lead?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="mx-auto max-w-6xl scroll-mt-20 border-t border-border px-4 py-14 first-of-type:border-t-0 sm:px-6 sm:py-20">
      <div className="grid gap-8 lg:grid-cols-[1fr_2fr] lg:gap-16">
        <div>
          <h2 className="text-balance text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{title}</h2>
          {lead ? <p className="mt-3 text-muted-foreground">{lead}</p> : null}
        </div>
        <div>{children}</div>
      </div>
    </section>
  );
}

export function Cards({ items }: { items: { title: string; text: string; href?: string }[] }) {
  return (
    <ul className="grid gap-x-10 sm:grid-cols-2">
      {items.map((i) => (
        <li key={i.title} className="border-t border-border py-4">
          <h3 className="font-semibold">{i.title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{i.text}</p>
          {i.href ? <a href={`${MAIN_SITE}${i.href}`} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">Leggi la guida →</a> : null}
        </li>
      ))}
    </ul>
  );
}

export function Faq({ items }: { items: { q: string; a: string; href?: string; label?: string }[] }) {
  return (
    <div className="divide-y divide-border border-y border-border">
      {items.map((f) => (
        <details key={f.q} className="group py-4">
          <summary className="flex cursor-pointer list-none items-start justify-between gap-4 font-medium marker:hidden [&::-webkit-details-marker]:hidden">{f.q}<span aria-hidden="true" className="text-xl leading-none text-muted-foreground transition-transform group-open:rotate-45">+</span></summary>
          <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
          {f.href ? <a href={`${MAIN_SITE}${f.href}`} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">{f.label ?? "Approfondisci"} →</a> : null}
        </details>
      ))}
    </div>
  );
}

export function CtaBand() {
  return (
    <section className="border-t border-border bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <h2 className="max-w-2xl text-balance text-3xl font-semibold tracking-[-0.03em] sm:text-[2.6rem] sm:leading-[1.1]">Mostraci il tuo magazzino.</h2>
        <p className="mt-4 max-w-xl text-muted-foreground">Dicci quanti articoli e quante ubicazioni hai e che gestionale usi. Prepariamo una prova con i tuoi dati.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Link href="/contatti" className={buttonVariants({ size: "xl", className: "w-full sm:w-auto" })}>Richiedi una prova</Link>
          <a href={CONTACT.phoneHref} className={buttonVariants({ size: "xl", variant: "ghost", className: "w-full sm:w-auto" })}>Chiama {CONTACT.phone}</a>
        </div>
      </div>
    </section>
  );
}
