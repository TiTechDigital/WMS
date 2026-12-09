import { describe, expect, it } from "vitest";
import { connectSftp } from "../src/edi/sftp.js";
import { startSftp } from "./helpers-sftp.js";

describe("SFTP transport", () => {
  it("lists, reads, writes, renames and creates folders on a real SSH connection, and refuses a wrong host key or password", async () => {
    const s = await startSftp();
    try {
      s.dirs.add("/in"); s.files.set("/in/a.edi", Buffer.from("hello"));
      const c = await connectSftp({ host: "127.0.0.1", port: s.port, username: s.user, password: s.password, hostFingerprint: s.fingerprint });
      expect((await c.list("/in")).map((f) => f.name)).toEqual(["a.edi"]);
      expect((await c.read("/in/a.edi")).toString()).toBe("hello");
      await c.mkdir("/in/processed");
      await c.write("/in/b.part", Buffer.from("world"));
      await c.move("/in/b.part", "/in/processed/b.edi");
      expect(s.files.get("/in/processed/b.edi")?.toString()).toBe("world");
      await c.end();
      await expect(connectSftp({ host: "127.0.0.1", port: s.port, username: s.user, password: s.password, hostFingerprint: "SHA256:" + "A".repeat(43) })).rejects.toThrow();
      await expect(connectSftp({ host: "127.0.0.1", port: s.port, username: s.user, password: "nope", hostFingerprint: s.fingerprint })).rejects.toThrow();
    } finally { await s.close(); }
  }, 30_000);
});
