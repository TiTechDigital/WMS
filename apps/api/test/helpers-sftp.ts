import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import ssh2 from "ssh2";

const { Server, utils } = ssh2;
const { OPEN_MODE, STATUS_CODE } = utils.sftp;

/** A small in-memory SFTP server for tests: password login, files and folders in a map. */
export async function startSftp(user = "partner", password = "secret") {
  // About one generated key in 200 cannot be read back by the library that made it: make another.
  let kp = utils.generateKeyPairSync("ed25519");
  while (utils.parseKey(kp.private) instanceof Error) kp = utils.generateKeyPairSync("ed25519");
  const files = new Map<string, Buffer>();
  const dirs = new Set<string>(["/"]);
  const norm = (p: string) => { const x = "/" + p.split("/").filter((s) => s && s !== ".").join("/"); return x; };
  const parent = (p: string) => norm(p.split("/").slice(0, -1).join("/"));
  const attrs = (isDir: boolean, size = 0) => ({ mode: (isDir ? 0o040755 : 0o100644), uid: 0, gid: 0, size, atime: 0, mtime: 0 });
  const server = new Server({ hostKeys: [kp.private] }, (client) => {
    client.on("authentication", (ctx) => { if (ctx.method === "password" && ctx.username === user && ctx.password === password) ctx.accept(); else ctx.reject(["password"]); });
    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();
        session.on("sftp", (acceptSftp) => {
          const sftp = acceptSftp();
          const handles = new Map<string, { path: string; dir?: boolean; read?: boolean; buf?: Buffer }>();
          let n = 0;
          const handle = (h: { path: string; dir?: boolean; buf?: Buffer }) => { const id = Buffer.from(String(++n)); handles.set(id.toString(), h); return id; };
          sftp.on("REALPATH", (id, p) => sftp.name(id, [{ filename: norm(p), longname: norm(p), attrs: attrs(true) }]));
          const stat = (id: number, p: string) => {
            const f = norm(p);
            if (dirs.has(f)) return sftp.attrs(id, attrs(true));
            const b = files.get(f);
            return b ? sftp.attrs(id, attrs(false, b.length)) : sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
          };
          sftp.on("STAT", stat); sftp.on("LSTAT", stat);
          sftp.on("OPENDIR", (id, p) => { const f = norm(p); return dirs.has(f) ? sftp.handle(id, handle({ path: f, dir: true })) : sftp.status(id, STATUS_CODE.NO_SUCH_FILE); });
          sftp.on("READDIR", (id, h) => {
            const x = handles.get(h.toString());
            if (!x || !x.dir) return sftp.status(id, STATUS_CODE.FAILURE);
            if (x.read) return sftp.status(id, STATUS_CODE.EOF);
            x.read = true;
            const list = [...dirs].filter((d) => d !== "/" && parent(d) === x.path).map((d) => ({ filename: d.split("/").pop()!, longname: `drwxr-xr-x 1 u g 0 Jan 1 00:00 ${d.split("/").pop()}`, attrs: attrs(true) }))
              .concat([...files].filter(([f]) => parent(f) === x.path).map(([f, b]) => ({ filename: f.split("/").pop()!, longname: `-rw-r--r-- 1 u g ${b.length} Jan 1 00:00 ${f.split("/").pop()}`, attrs: attrs(false, b.length) })));
            return list.length ? sftp.name(id, list) : sftp.status(id, STATUS_CODE.EOF);
          });
          sftp.on("OPEN", (id, p, flags) => {
            const f = norm(p);
            if (flags & OPEN_MODE.WRITE) { files.set(f, Buffer.alloc(0)); return sftp.handle(id, handle({ path: f })); }
            return files.has(f) ? sftp.handle(id, handle({ path: f })) : sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
          });
          sftp.on("READ", (id, h, offset, length) => {
            const x = handles.get(h.toString()), b = x && files.get(x.path);
            if (!b) return sftp.status(id, STATUS_CODE.FAILURE);
            if (offset >= b.length) return sftp.status(id, STATUS_CODE.EOF);
            return sftp.data(id, b.subarray(offset, offset + length));
          });
          sftp.on("WRITE", (id, h, offset, data) => {
            const x = handles.get(h.toString());
            if (!x) return sftp.status(id, STATUS_CODE.FAILURE);
            const cur = files.get(x.path) ?? Buffer.alloc(0), next = Buffer.alloc(Math.max(cur.length, offset + data.length));
            cur.copy(next); data.copy(next, offset); files.set(x.path, next);
            return sftp.status(id, STATUS_CODE.OK);
          });
          sftp.on("FSTAT", (id, h) => { const x = handles.get(h.toString()); const b = x && files.get(x.path); return b ? sftp.attrs(id, attrs(false, b.length)) : sftp.status(id, STATUS_CODE.FAILURE); });
          sftp.on("FSETSTAT", (id) => sftp.status(id, STATUS_CODE.OK));
          sftp.on("SETSTAT", (id) => sftp.status(id, STATUS_CODE.OK));
          sftp.on("CLOSE", (id, h) => { handles.delete(h.toString()); sftp.status(id, STATUS_CODE.OK); });
          sftp.on("MKDIR", (id, p) => { dirs.add(norm(p)); sftp.status(id, STATUS_CODE.OK); });
          sftp.on("RENAME", (id, a, b) => {
            const from = norm(a), to = norm(b);
            if (files.has(from)) { files.set(to, files.get(from)!); files.delete(from); return sftp.status(id, STATUS_CODE.OK); }
            return sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
          });
          sftp.on("REMOVE", (id, p) => { files.delete(norm(p)); sftp.status(id, STATUS_CODE.OK); });
        });
      });
    });
    client.on("error", () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const blob = utils.parseKey(kp.public)
  const key = Array.isArray(blob) ? blob[0] : blob;
  if (key instanceof Error) throw key;
  const fingerprint = "SHA256:" + createHash("sha256").update(key.getPublicSSH()).digest("base64").replace(/=+$/, "");
  return { port, fingerprint, files, dirs, user, password, close: () => new Promise<void>((r) => server.close(() => r())) };
}
