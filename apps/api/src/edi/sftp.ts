import SftpClient from "ssh2-sftp-client";

export interface SftpConfig { host: string; port: number; username: string; password?: string; privateKey?: string; hostFingerprint: string }
export interface SftpSession {
  list(dir: string): Promise<{ name: string; size: number }[]>;
  read(path: string): Promise<Buffer>;
  write(path: string, data: Buffer): Promise<void>;
  move(from: string, to: string): Promise<void>;
  mkdir(dir: string): Promise<void>;
  end(): Promise<void>;
}
/** Opens a session. Replaceable so the transport logic can be tested without a server. */
export type SftpConnector = (c: SftpConfig) => Promise<SftpSession>;

/** "SHA256:base64..." (as OpenSSH prints it) or hex, with or without colons, to lower-case hex of the SHA-256 of the host key. */
export function fingerprintHex(f: string): string {
  const t = f.trim();
  if (/^SHA256:/i.test(t)) return Buffer.from(t.slice(7).replace(/=+$/, ""), "base64").toString("hex");
  return t.replace(/[:\s]/g, "").toLowerCase();
}

export const connectSftp: SftpConnector = async (c) => {
  const expected = fingerprintHex(c.hostFingerprint);
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error("The host key fingerprint must be a SHA-256 fingerprint.");
  const client = new SftpClient();
  await client.connect({
    host: c.host, port: c.port, username: c.username, password: c.password, privateKey: c.privateKey, readyTimeout: 15_000,
    hostHash: "sha256",
    // The server proves itself with its host key; anything other than the pinned one is refused.
    hostVerifier: (hash: string) => hash.toLowerCase() === expected,
  });
  return {
    list: async (dir) => (await client.list(dir)).filter((f) => f.type === "-").map((f) => ({ name: f.name, size: f.size })),
    read: async (path) => (await client.get(path)) as Buffer,
    write: async (path, data) => { await client.put(data, path); },
    move: async (from, to) => { await client.rename(from, to); },
    mkdir: async (dir) => { await client.mkdir(dir, true); },
    end: async () => { await client.end().catch(() => undefined); },
  };
};
