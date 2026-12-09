import { config } from "../config.js";
import { translate, type Locale } from "../i18n.js";

export interface Mail { to: string; subject: string; text: string; html?: string }
export interface MailResult { sent: boolean; reason?: string; id?: string }

/** Everything goes through here, so there is one place that knows about the provider. Failures never throw: a mail problem must not break the action that triggered it. */
export async function sendMail(m: Mail, log: { warn: (o: unknown, msg?: string) => void } = console as never): Promise<MailResult> {
  if (!config.resendApiKey) return { sent: false, reason: "RESEND_API_KEY is not set" };
  // Test mode: until a sending domain is verified, the provider only delivers to the account owner. Send everything there and say who it was for.
  const redirected = config.mailRedirectTo && config.mailRedirectTo.toLowerCase() !== m.to.toLowerCase();
  const to = config.mailRedirectTo || m.to;
  const subject = redirected ? `[for ${m.to}] ${m.subject}` : m.subject;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${config.resendApiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: config.mailFrom, to: [to], subject, text: m.text, ...(m.html ? { html: m.html } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) { log.warn({ status: res.status, message: body.message }, "mail rejected by provider"); return { sent: false, reason: body.message ?? `provider answered ${res.status}` }; }
    return { sent: true, id: body.id };
  } catch (e) {
    log.warn({ err: (e as Error).message }, "mail could not be sent");
    return { sent: false, reason: (e as Error).message };
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

type Copy = Record<Locale, string>;
const T = (en: string, it: string, sq: string): Copy => ({ en, it, sq });
const RESET = {
  subject: T("Reset your Stokka password", "Reimposta la tua password Stokka", "Rivendos fjalëkalimin tënd të Stokka"),
  hi: T("Hi {name},", "Ciao {name},", "Përshëndetje {name},"),
  intro: T("Someone asked to reset the password for your Stokka account.", "Qualcuno ha chiesto di reimpostare la password del tuo account Stokka.", "Dikush kërkoi rivendosjen e fjalëkalimit të llogarisë tënde Stokka."),
  textOpen: T("Open this link to choose a new one (it works once and expires in {minutes} minutes):", "Apri questo link per sceglierne una nuova (funziona una sola volta e scade tra {minutes} minuti):", "Hap këtë lidhje për të zgjedhur një të re (funksionon një herë dhe skadon pas {minutes} minutash):"),
  htmlOpen: T("Use the button to choose a new one. It works once and expires in {minutes} minutes.", "Usa il pulsante per sceglierne una nuova. Funziona una sola volta e scade tra {minutes} minuti.", "Përdor butonin për të zgjedhur një të re. Funksionon një herë dhe skadon pas {minutes} minutash."),
  button: T("Choose a new password", "Scegli una nuova password", "Zgjidh një fjalëkalim të ri"),
  ignore: T("If you did not ask for this, ignore this email: your password stays as it is.", "Se non l'hai chiesto tu, ignora questa email: la tua password resta invariata.", "Nëse nuk e ke kërkuar ti, injoroje këtë email: fjalëkalimi yt mbetet siç është."),
};
const INVITE = {
  subject: T("{by} invited you to Stokka", "{by} ti ha invitato su Stokka", "{by} të ftoi në Stokka"),
  created: T("{by} created a Stokka account for you at {company} (role: {role}).", "{by} ha creato per te un account Stokka presso {company} (ruolo: {role}).", "{by} krijoi për ty një llogari Stokka te {company} (roli: {role})."),
  textOpen: T("Open this link to choose your password (it works once and expires in {days} days):", "Apri questo link per scegliere la tua password (funziona una sola volta e scade tra {days} giorni):", "Hap këtë lidhje për të zgjedhur fjalëkalimin (funksionon një herë dhe skadon pas {days} ditësh):"),
  code: T("To sign in afterwards you will need your company code:", "Per accedere in seguito ti servirà il codice azienda:", "Për të hyrë më pas do të të duhet kodi i kompanisë:"),
  button: T("Choose your password", "Scegli la tua password", "Zgjidh fjalëkalimin"),
  note: T("The link works once and expires in {days} days.", "Il link funziona una sola volta e scade tra {days} giorni.", "Lidhja funksionon një herë dhe skadon pas {days} ditësh."),
};
const fill = (c: Copy, l: Locale, v: Record<string, string | number> = {}) => c[l].replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
export const TEST_MAIL = { subject: T("Stokka test email", "Email di prova Stokka", "Email provë Stokka"), text: T("Email is working. You can ignore this message.", "L'email funziona. Puoi ignorare questo messaggio.", "Email-i funksionon. Mund ta injorosh këtë mesazh.") };
export const mailText = (c: Copy, l: Locale) => c[l];

export function passwordResetMail(opts: { name: string; link: string; minutes: number; locale?: Locale }): Pick<Mail, "subject" | "text" | "html"> {
  const l = opts.locale ?? "en";
  const v = { name: opts.name, minutes: opts.minutes };
  return {
    subject: fill(RESET.subject, l),
    text: `${fill(RESET.hi, l, v)}\n\n${fill(RESET.intro, l)} ${fill(RESET.textOpen, l, v)}\n\n${opts.link}\n\n${fill(RESET.ignore, l)}\n`,
    html: `<p>${esc(fill(RESET.hi, l, v))}</p><p>${fill(RESET.intro, l)} ${fill(RESET.htmlOpen, l, v)}</p><p><a href="${esc(opts.link)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;border-radius:6px;text-decoration:none">${fill(RESET.button, l)}</a></p><p style="color:#666;font-size:13px">${fill(RESET.ignore, l)}</p>`,
  };
}

export function inviteMail(opts: { name: string; invitedBy: string; company: string; companyCode: string; role: string; link: string; days: number; locale?: Locale }): Pick<Mail, "subject" | "text" | "html"> {
  const l = opts.locale ?? "en";
  const role = translate(opts.role, l);
  const v = { by: opts.invitedBy, company: opts.company, role, days: opts.days, name: opts.name };
  return {
    subject: fill(INVITE.subject, l, v),
    text: `${fill(RESET.hi, l, v)}\n\n${fill(INVITE.created, l, v)}\n\n${fill(INVITE.textOpen, l, v)}\n\n${opts.link}\n\n${fill(INVITE.code, l)} ${opts.companyCode}\n`,
    html: `<p>${esc(fill(RESET.hi, l, v))}</p><p>${esc(fill(INVITE.created, l, { ...v, by: "\u0001", company: "\u0002" })).replace("\u0001", esc(opts.invitedBy)).replace("\u0002", `<b>${esc(opts.company)}</b>`)}</p><p><a href="${esc(opts.link)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;border-radius:6px;text-decoration:none">${fill(INVITE.button, l)}</a></p><p style="color:#666;font-size:13px">${fill(INVITE.note, l, v)} ${fill(INVITE.code, l)} <b>${esc(opts.companyCode)}</b></p>`,
  };
}

const DOCK = {
  booked: T("Dock appointment {number} confirmed", "Appuntamento in baia {number} confermato", "Takimi në rampë {number} u konfirmua"),
  cancelled: T("Dock appointment {number} cancelled", "Appuntamento in baia {number} annullato", "Takimi në rampë {number} u anulua"),
  hi: T("Hello {name},", "Buongiorno {name},", "Përshëndetje {name},"),
  when: T("{company} expects {carrier} on {date} from {from} to {to} ({zone}).", "{company} attende {carrier} il {date} dalle {from} alle {to} ({zone}).", "{company} pret {carrier} më {date} nga {from} deri më {to} ({zone})."),
  code: T("To cancel or change it, use this code on the booking page: {code}", "Per annullarlo o cambiarlo usa questo codice nella pagina di prenotazione: {code}", "Për ta anuluar ose ndryshuar përdor këtë kod në faqen e rezervimit: {code}"),
  bye: T("The appointment {number} has been cancelled and the slot is free again.", "L'appuntamento {number} è stato annullato e lo slot è di nuovo libero.", "Takimi {number} u anulua dhe vendi është sërish i lirë."),
};
export function dockBookingMail(opts: { kind: "booked" | "cancelled"; number: string; name: string; company: string; carrier: string; date: string; from: string; to: string; zone: string; code?: string; locale?: Locale }): Pick<Mail, "subject" | "text"> {
  const l = opts.locale ?? "en";
  const v = { number: opts.number, name: opts.name || opts.carrier, company: opts.company, carrier: opts.carrier, date: opts.date, from: opts.from, to: opts.to, zone: opts.zone, code: opts.code ?? "" };
  const body = opts.kind === "booked" ? `${fill(DOCK.when, l, v)}\n\n${fill(DOCK.code, l, v)}` : fill(DOCK.bye, l, v);
  return { subject: fill(DOCK[opts.kind], l, v), text: `${fill(DOCK.hi, l, v)}\n\n${body}\n` };
}

const STAFF = {
  booked: T("{carrier} booked dock appointment {number}", "{carrier} ha prenotato l'appuntamento in baia {number}", "{carrier} rezervoi takimin në rampë {number}"),
  cancelled: T("{carrier} cancelled dock appointment {number}", "{carrier} ha annullato l'appuntamento in baia {number}", "{carrier} anuloi takimin në rampë {number}"),
  no_show: T("No-show: {carrier}, appointment {number}", "Mancato arrivo: {carrier}, appuntamento {number}", "Mosardhje: {carrier}, takimi {number}"),
  detention: T("{carrier} ({plate}) has been on site {minutes} minutes: over the {free} free minutes", "{carrier} ({plate}) è in sede da {minutes} minuti: oltre i {free} minuti gratuiti", "{carrier} ({plate}) është në vend prej {minutes} minutash: mbi {free} minutat falas"),
  when: T("Slot: {when}.", "Slot: {when}.", "Koha: {when}."),
};
export function dockStaffMail(o: { kind: "booked" | "cancelled" | "no_show" | "detention"; number: string; carrier: string; plate?: string; minutes?: number; free?: number; when?: string; locale?: Locale }): Pick<Mail, "subject" | "text"> {
  const l = o.locale ?? "en";
  const v = { number: o.number, carrier: o.carrier, plate: o.plate || "–", minutes: o.minutes ?? 0, free: o.free ?? 0, when: o.when ?? "" };
  const subject = fill(STAFF[o.kind], l, v);
  return { subject, text: `${subject}\n${o.when ? "\n" + fill(STAFF.when, l, v) + "\n" : ""}` };
}

const TRACK = {
  in_transit: T("Your parcel from {company} is on its way", "Il tuo pacco da {company} è in viaggio", "Pakoja jote nga {company} është në rrugë"),
  out_for_delivery: T("Your parcel from {company} is out for delivery today", "Il tuo pacco da {company} è in consegna oggi", "Pakoja jote nga {company} po dorëzohet sot"),
  delivered: T("Your parcel from {company} has been delivered", "Il tuo pacco da {company} è stato consegnato", "Pakoja jote nga {company} u dorëzua"),
  exception: T("There is a problem with your parcel from {company}", "C'è un problema con il tuo pacco da {company}", "Ka një problem me pakon tënde nga {company}"),
  returned: T("Your parcel from {company} is being returned", "Il tuo pacco da {company} sta tornando al mittente", "Pakoja jote nga {company} po kthehet te dërguesi"),
  carrier: T("Carrier: {carrier}. Shipment {number}.", "Corriere: {carrier}. Spedizione {number}.", "Transportuesi: {carrier}. Dërgesa {number}."),
  open: T("Follow it here:", "Seguilo qui:", "Ndiqe këtu:"),
  stop: T("Stop these emails:", "Non ricevere più queste email:", "Ndalo këto email:"),
  sent: T("{company} sent you this link to follow your parcel.", "{company} ti ha mandato questo link per seguire il tuo pacco.", "{company} të dërgoi këtë lidhje për të ndjekur pakon."),
  sentSubject: T("Follow your parcel from {company}", "Segui il tuo pacco da {company}", "Ndiqe pakon tënde nga {company}"),
};
export function trackingMail(o: { kind: "in_transit" | "out_for_delivery" | "delivered" | "exception" | "returned" | "link"; number: string; company: string; carrier: string; link: string; unsubscribe?: string; locale?: Locale }): Pick<Mail, "subject" | "text"> {
  const l = o.locale ?? "en";
  const v = { number: o.number, company: o.company, carrier: o.carrier };
  const subject = fill(o.kind === "link" ? TRACK.sentSubject : TRACK[o.kind], l, v);
  const head = o.kind === "link" ? fill(TRACK.sent, l, v) : subject;
  return { subject, text: `${head}\n${fill(TRACK.carrier, l, v)}\n\n${fill(TRACK.open, l)}\n${o.link}\n${o.unsubscribe ? `\n${fill(TRACK.stop, l)}\n${o.unsubscribe}\n` : ""}` };
}
