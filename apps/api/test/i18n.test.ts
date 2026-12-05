import { describe, expect, it } from "vitest";
import { localeOf, translate } from "../src/i18n.js";
import { MESSAGES } from "../src/i18n-messages.js";
import { PASSWORD, useApp } from "./helpers.js";
import { inviteMail, passwordResetMail } from "../src/services/mail.js";

describe("server translations", () => {
  it("picks the language from x-locale, then Accept-Language, else English", () => {
    expect(localeOf({ headers: { "x-locale": "sq" } })).toBe("sq");
    expect(localeOf({ headers: { "accept-language": "it-IT,it;q=0.9,en;q=0.8" } })).toBe("it");
    expect(localeOf({ headers: { "accept-language": "de-DE" } })).toBe("en");
    expect(localeOf({ headers: {} })).toBe("en");
  });
  it("translates fixed and parameterised messages, leaves unknown text alone", () => {
    expect(translate("Wrong email or password. After several wrong attempts, sign-in pauses for a few minutes.", "it")).toBe("Email o password errata. Dopo vari tentativi errati l'accesso si sospende per alcuni minuti.");
    expect(translate("Wrong email or password. After several wrong attempts, sign-in pauses for a few minutes.", "en")).toBe("Wrong email or password. After several wrong attempts, sign-in pauses for a few minutes.");
    expect(translate("Too many requests. Try again in 7 seconds.", "sq")).toBe("Shumë kërkesa. Provo përsëri pas 7 sekondash.");
    expect(translate("Order not found.", "it")).toBe("Non trovato: Ordine.");
    expect(translate("The order is shipped; this action needs it to be allocated.", "it")).toBe("L'ordine è spedito; questa azione richiede che sia allocato.");
    expect(translate("2 lines have not been counted.", "sq")).toBe("2 rreshta nuk janë numëruar.");
    expect(translate("something never seen", "sq")).toBe("something never seen");
  });
  it("keeps the same {n} markers in every language", () => {
    for (const [en, it, sq] of MESSAGES) {
      const need = (en.match(/\{\d+\}/g) ?? []).sort().join();
      expect((it.match(/\{\d+\}/g) ?? []).sort().join(), en).toBe(need);
      expect((sq.match(/\{\d+\}/g) ?? []).sort().join(), en).toBe(need);
    }
  });
  it("writes emails in the chosen language", () => {
    const base = { name: "Ana", link: "https://x/y", minutes: 30 };
    expect(passwordResetMail({ ...base, locale: "en" }).subject).toBe("Reset your Stokka password");
    expect(passwordResetMail({ ...base, locale: "it" }).text).toContain("Ciao Ana");
    const inv = inviteMail({ name: "Ana", invitedBy: "Bo", company: "Acme", companyCode: "acme", role: "Operator", link: "https://x", days: 7, locale: "sq" });
    expect(inv.subject).toBe("Bo të ftoi në Stokka");
    expect(inv.text).toContain("roli: Operator");
  });
});

const ctx = useApp();
describe("API errors follow the request language", () => {
  const login = (locale?: string) => ctx.app.inject({ method: "POST", url: "/auth/login", headers: locale ? { "x-locale": locale } : {}, payload: { tenant: "acme", email: ctx.world.users.Operator.email, password: PASSWORD + "x" } });
  it("answers in English, Italian and Albanian", async () => {
    expect((await login()).json().message).toBe("Wrong email or password. After several wrong attempts, sign-in pauses for a few minutes.");
    expect((await login("it")).json().message).toBe("Email o password errata. Dopo vari tentativi errati l'accesso si sospende per alcuni minuti.");
    expect((await login("sq")).json().message).toBe("Email ose fjalëkalim i gabuar. Pas disa përpjekjeve të gabuara, hyrja pezullohet për disa minuta.");
  });
});
