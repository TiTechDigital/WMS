import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";

const ctx = useApp();
const as = async (r: "Viewer" | "Operator" | "Supervisor" | "Manager") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const base = () => `/sites/${ctx.world.siteId}/documents`;
const up = (cookie: string, over: Record<string, unknown> = {}, content = Buffer.from("%PDF-1.4 test")) =>
  ctx.app.inject({ method: "POST", url: base(), headers: { cookie }, payload: { name: "bol.pdf", mime: "application/pdf", kind: "BOL", ref: "SO-1", data: content.toString("base64"), ...over } });

describe("documents", () => {
  it("stores a file, lists it without its bytes and serves it back as a download", async () => {
    const op = await as("Operator");
    const r = await up(op);
    expect(r.statusCode).toBe(201);
    expect(r.json().number).toBe("DOC-10001");
    const list = (await ctx.app.inject({ method: "GET", url: base(), headers: { cookie: await as("Viewer") } })).json().documents;
    expect(list[0]).toMatchObject({ number: "DOC-10001", name: "bol.pdf", mime: "application/pdf", size: 13, kind: "BOL", ref: "SO-1", uploadedBy: "Test Operator" });
    expect(list[0].content).toBeUndefined();
    const f = await ctx.app.inject({ method: "GET", url: `/documents/${r.json().id}/file`, headers: { cookie: await as("Viewer") } });
    expect(f.rawPayload.toString()).toBe("%PDF-1.4 test");
    expect(f.headers["content-disposition"]).toContain("attachment");
    expect(f.headers["x-content-type-options"]).toBe("nosniff");
    expect(f.headers["content-security-policy"]).toBe("default-src 'none'; sandbox"); // a file opened in the browser can run nothing
  });
  it("does not reuse document numbers after a deletion", async () => {
    const operator = await as("Operator");
    const first = await up(operator);
    const second = await up(operator);
    expect(second.json().number).toBe("DOC-10002");
    const removed = await ctx.app.inject({ method: "DELETE", url: `/documents/${first.json().id}`, headers: { cookie: await as("Manager") } });
    expect(removed.statusCode).toBe(200);
    expect((await up(operator)).json().number).toBe("DOC-10003");
  });
  it("refuses wrong types, disguised files, empty and oversized files, and bad data", async () => {
    const op = await as("Operator");
    expect((await up(op, { name: "run.exe", mime: "application/x-msdownload" })).json().error).toBe("invalid_file");
    expect((await up(op, {}, Buffer.from("MZ not a pdf at all"))).json().message).toMatch(/do not match/);
    expect((await up(op, { name: "a.png", mime: "image/png" }, Buffer.from("%PDF-1.4"))).statusCode).toBe(422);
    expect((await up(op, { name: "a.txt", mime: "text/plain" }, Buffer.from([0x68, 0x00, 0x69]))).statusCode).toBe(422);
    expect((await up(op, { data: "!!!" })).statusCode).toBe(422);
    expect((await up(op, {}, Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(5 * 1024 * 1024)]))).statusCode).toBe(422);
    expect((await up(op, { name: "ok.txt", mime: "text/plain" }, Buffer.from("hello"))).statusCode).toBe(201);
  });
  it("strips path parts from the name; uploading needs Operator; deleting needs Manager", async () => {
    const r = await up(await as("Operator"), { name: "..\\..\\etc\\secret<.pdf" });
    expect((await ctx.app.inject({ method: "GET", url: base(), headers: { cookie: await as("Viewer") } })).json().documents[0].name).toBe("secret.pdf");
    expect((await up(await as("Viewer"))).statusCode).toBe(403);
    const del = (cookie: string) => ctx.app.inject({ method: "DELETE", url: `/documents/${r.json().id}`, headers: { cookie } });
    expect((await del(await as("Operator"))).statusCode).toBe(403);
    expect((await del(await as("Manager"))).statusCode).toBe(200);
    expect((await del(await as("Manager"))).statusCode).toBe(404);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'document.%'")).rows[0].n).toBe(2);
  });
});
