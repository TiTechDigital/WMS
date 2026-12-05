// @vitest-environment node
import { describe, expect, it } from "vitest";
import net from "node:net";
// @ts-expect-error plain JS tool, no types
import { isPrivateHost, sendToPrinter } from "../../tools/print-agent/agent.mjs";

describe("print agent", () => {
  it("only prints to private network addresses", () => {
    for (const h of ["10.1.2.3", "192.168.0.9", "172.16.0.1"]) expect(isPrivateHost(h)).toBe(true);
    for (const h of ["8.8.8.8", "127.0.0.1", "169.254.169.254", "printer.example.com", "192.168.0.256"]) expect(isPrivateHost(h)).toBe(false);
  });
  it("sends the label bytes to the printer port", async () => {
    let got = "";
    const srv = net.createServer((s) => s.on("data", (d) => { got += d.toString(); }));
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as net.AddressInfo).port;
    await sendToPrinter("127.0.0.1", port, "^XA^FDhello^FS^XZ");
    await new Promise((r) => setTimeout(r, 50));
    srv.close();
    expect(got).toBe("^XA^FDhello^FS^XZ");
  });
  it("reports a printer that does not answer", async () => {
    await expect(sendToPrinter("127.0.0.1", 1, "x", 500)).rejects.toThrow();
  });
});
