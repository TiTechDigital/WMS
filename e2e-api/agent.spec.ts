import { expect, test } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, AGENT_API as API, uniq } from "./helpers";

const AGENT = path.resolve("tools/print-agent/agent.mjs");

test("the print agent program enrols with a code, collects a label and reports back", async () => {
  const admin = await api("Admin");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agent-")), "agent.json");
  const env = { ...process.env, STOKKA_AGENT_FILE: file };
  const made = await admin.post("/devices", { kind: "agent", name: uniq("AGENT") });
  expect(made.status).toBe(201);
  execFileSync("node", [AGENT, "enroll", String(made.body.enrollmentCode), "--url", API], { env });
  expect(JSON.parse(fs.readFileSync(file, "utf8")).key).toMatch(/\./);

  const pr = await admin.post("/devices", { kind: "printer", name: uniq("ZB"), host: "10.255.255.1", port: 9100, agentId: made.body.id });
  expect(pr.status).toBe(201);
  const sent = await admin.post(`/devices/${pr.body.id}/print`, { zpl: "^XA^FDagent^FS^XZ" });
  expect(sent.body).toMatchObject({ queued: true });

  // The printer address does not exist, so the agent must report a failure — proving the whole loop (poll, try, report) ran.
  const proc = spawn("node", [AGENT], { env });
  try {
    await expect.poll(async () => (await admin.get<{ jobs: { printer: string; status: string; error: string | null }[] }>("/devices/print-jobs")).jobs.find((j) => j.status === "failed")?.status, { timeout: 30_000 }).toBe("failed");
  } finally { proc.kill(); }
  await admin.dispose();
});
