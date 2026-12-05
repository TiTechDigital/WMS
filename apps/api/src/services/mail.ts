import { config } from "../config.js";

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

export function passwordResetMail(opts: { name: string; link: string; minutes: number }): Pick<Mail, "subject" | "text" | "html"> {
  return {
    subject: "Reset your Stokka password",
    text: `Hi ${opts.name},\n\nSomeone asked to reset the password for your Stokka account. Open this link to choose a new one (it works once and expires in ${opts.minutes} minutes):\n\n${opts.link}\n\nIf you did not ask for this, ignore this email: your password stays as it is.\n`,
    html: `<p>Hi ${esc(opts.name)},</p><p>Someone asked to reset the password for your Stokka account. Use the button to choose a new one. It works once and expires in ${opts.minutes} minutes.</p><p><a href="${esc(opts.link)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;border-radius:6px;text-decoration:none">Choose a new password</a></p><p style="color:#666;font-size:13px">If you did not ask for this, ignore this email: your password stays as it is.</p>`,
  };
}

export function inviteMail(opts: { name: string; invitedBy: string; company: string; companyCode: string; role: string; link: string; days: number }): Pick<Mail, "subject" | "text" | "html"> {
  return {
    subject: `${opts.invitedBy} invited you to Stokka`,
    text: `Hi ${opts.name},\n\n${opts.invitedBy} created a Stokka account for you at ${opts.company} (role: ${opts.role}).\n\nOpen this link to choose your password (it works once and expires in ${opts.days} days):\n\n${opts.link}\n\nTo sign in afterwards you will need your company code: ${opts.companyCode}\n`,
    html: `<p>Hi ${esc(opts.name)},</p><p>${esc(opts.invitedBy)} created a Stokka account for you at <b>${esc(opts.company)}</b> (role: ${esc(opts.role)}).</p><p><a href="${esc(opts.link)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;border-radius:6px;text-decoration:none">Choose your password</a></p><p style="color:#666;font-size:13px">The link works once and expires in ${opts.days} days. To sign in afterwards you will need your company code: <b>${esc(opts.companyCode)}</b></p>`,
  };
}
