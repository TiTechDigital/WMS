import { describe, expect, it } from "vitest";
import { As2Error, buildAs2, buildMdn, generateIdentity, inspectIdentity, readAs2, readMdn } from "../src/edi/as2.js";

describe("AS2", () => {
  it("signs, encrypts, decrypts and verifies; the receipt checks out and carries the same MIC", async () => {
    const [us, them, stranger] = await Promise.all([generateIdentity("us"), generateIdentity("them"), generateIdentity("stranger")]);
    const payload = Buffer.from("UNA:+.? '\nUNB+UNOC:3+A:14+B:14+260301:0830+1'\nUNZ+0+1'\n");
    const out = await buildAs2({ payload, filename: "orders.edi", from: "US", to: "THEM", ourCert: us.cert, ourKey: us.key, partnerCert: them.cert });
    expect(out.headers["content-type"]).toMatch(/pkcs7-mime/);
    expect(out.body.includes(Buffer.from("UNB+UNOC"))).toBe(false); // encrypted on the wire
    const got = await readAs2({ headers: out.headers, body: out.body, ourCert: them.cert, ourKey: them.key, partnerCert: us.cert });
    expect(got.payload.toString()).toBe(payload.toString().replace(/\n/g, "\r\n")); // line ends travel as CRLF
    expect(got.signed).toBe(true);
    expect(got.mic).toBe(out.mic);
    // not decryptable by anyone else, and not accepted if signed by someone else
    await expect(readAs2({ headers: out.headers, body: out.body, ourCert: stranger.cert, ourKey: stranger.key, partnerCert: us.cert })).rejects.toBeInstanceOf(As2Error);
    await expect(readAs2({ headers: out.headers, body: out.body, ourCert: them.cert, ourKey: them.key, partnerCert: stranger.cert })).rejects.toMatchObject({ code: "bad_signature" });
    // tampering is caught
    const bad = Buffer.from(out.body); bad[bad.length - 40] ^= 0xff;
    await expect(readAs2({ headers: out.headers, body: bad, ourCert: them.cert, ourKey: them.key, partnerCert: us.cert })).rejects.toBeInstanceOf(As2Error);

    const mdn = await buildMdn({ originalMessageId: out.messageId, from: "THEM", to: "US", mic: got.mic, ok: true, ourCert: them.cert, ourKey: them.key });
    const r = await readMdn({ headers: mdn.headers, body: mdn.body, partnerCert: them.cert, expectedMic: out.mic });
    expect(r).toMatchObject({ ok: true, micMatches: true });
    expect((await readMdn({ headers: mdn.headers, body: mdn.body, partnerCert: them.cert, expectedMic: "other" })).micMatches).toBe(false);
    await expect(readMdn({ headers: mdn.headers, body: mdn.body, partnerCert: stranger.cert, expectedMic: out.mic })).rejects.toMatchObject({ code: "bad_mdn_signature" });
    const failed = await buildMdn({ originalMessageId: out.messageId, from: "THEM", to: "US", mic: got.mic, ok: false, text: "unknown product", ourCert: them.cert, ourKey: them.key });
    expect((await readMdn({ headers: failed.headers, body: failed.body, partnerCert: them.cert, expectedMic: out.mic })).ok).toBe(false);
  }, 60_000);

  it("works without encryption (signed only) and refuses unsigned messages unless allowed", async () => {
    const [us, them] = await Promise.all([generateIdentity("us"), generateIdentity("them")]);
    const payload = Buffer.from("hello EDI\n");
    const out = await buildAs2({ payload, filename: "a.edi", from: "US", to: "THEM", ourCert: us.cert, ourKey: us.key, partnerCert: them.cert, encrypt: false });
    expect(out.headers["content-type"]).toMatch(/multipart\/signed/);
    expect((await readAs2({ headers: out.headers, body: out.body, ourCert: them.cert, ourKey: them.key, partnerCert: us.cert })).payload.toString()).toBe("hello EDI\r\n");
    await expect(readAs2({ headers: { "content-type": "application/edifact" }, body: payload, ourCert: them.cert, ourKey: them.key, partnerCert: us.cert })).rejects.toMatchObject({ code: "unsigned" });
    expect((await readAs2({ headers: { "content-type": "application/edifact" }, body: payload, ourCert: them.cert, ourKey: them.key, partnerCert: us.cert, allowUnsigned: true })).signed).toBe(false);
  }, 60_000);

  it("inspects certificates and checks a key belongs to its certificate", async () => {
    const [a, b] = await Promise.all([generateIdentity("alpha"), generateIdentity("beta")]);
    const info = await inspectIdentity(a.cert, a.key);
    expect(info.subject).toContain("alpha");
    expect(info.keyMatches).toBe(true);
    expect((await inspectIdentity(a.cert, b.key)).keyMatches).toBe(false);
    expect(new Date(info.notAfter).getTime()).toBeGreaterThan(Date.now());
  }, 60_000);
});
