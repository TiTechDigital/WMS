import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError, notFound } from "../errors.js";
import { MAX_DOC_BYTES, safeFileName, validateDocument } from "@/lib/domain/documents";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Upload = z.object({
  name: z.string().min(1).max(300), mime: z.string().max(100), kind: z.enum(["BOL", "POD", "Invoice", "Certificate", "Photo", "Other"]),
  ref: z.string().trim().max(40).default(""), data: z.string().min(1).max(Math.ceil((MAX_DOC_BYTES * 4) / 3) + 16),
});

/** The file's first bytes must match what its type claims, so a renamed executable cannot pass as a PDF or image. */
function signatureOk(mime: string, b: Buffer): boolean {
  switch (mime) {
    case "application/pdf": return b.subarray(0, 5).toString("latin1") === "%PDF-";
    case "image/png": return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "image/jpeg": return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    default: return !b.includes(0); // csv and txt: text only, no binary bytes
  }
}

export function documentRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/documents", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT d.id, d.number, d.name, d.mime, d.size, d.kind, d.ref, d.created_at AS "createdAt", us.name AS "uploadedBy"
         FROM documents d LEFT JOIN users us ON us.id = d.uploaded_by WHERE d.tenant_id = $1 AND d.site_id = $2 ORDER BY d.created_at DESC, d.number DESC LIMIT 500`, [u.tenantId, siteId]);
    return { documents: rows };
  });

  // Files travel as base64 in JSON (about a third bigger), so this route allows a larger body than the rest of the API.
  app.post("/sites/:siteId/documents", { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    const u = requirePermission(req, "doc.upload");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Upload.parse(req.body);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b.data)) throw new HttpError(422, "invalid_file", "The file data is not valid.");
    const bytes = Buffer.from(b.data, "base64");
    const name = safeFileName(b.name);
    const bad = validateDocument({ name, size: bytes.length, type: b.mime });
    if (bad) throw new HttpError(422, "invalid_file", bad);
    if (!signatureOk(b.mime, bytes)) throw new HttpError(422, "invalid_file", "The file's contents do not match its type.");
    const out = await withTx(db, async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`doc:${u.tenantId}`]);
      const n = (await tx.query("SELECT count(*)::int AS n FROM documents WHERE tenant_id = $1", [u.tenantId])).rows[0].n as number;
      const number = `DOC-${10001 + n}`;
      const id = (await tx.query(
        "INSERT INTO documents(tenant_id, site_id, number, name, mime, size, kind, ref, content, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
        [u.tenantId, siteId, number, name, b.mime, bytes.length, b.kind, b.ref, bytes, u.id])).rows[0].id as string;
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "document.uploaded", entity: number, details: { name, kind: b.kind, size: bytes.length } });
      return { id, number };
    });
    return reply.code(201).send(out);
  });

  /** Always sent as a download with sniffing off, so an uploaded file can never run as a page in our origin. */
  app.get("/documents/:id/file", async (req, reply) => {
    const u = requireAuth(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    const d = (await db.query("SELECT site_id, name, mime, content FROM documents WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!d) throw notFound("Document");
    requireSite(u, d.site_id);
    return reply.header("content-type", d.mime).header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(d.name)}`).header("x-content-type-options", "nosniff").header("content-security-policy", "default-src 'none'; sandbox").header("cache-control", "private, no-store").send(d.content);
  });

  app.delete("/documents/:id", async (req) => {
    const u = requirePermission(req, "doc.delete");
    const { id } = z.object({ id: Id }).parse(req.params);
    return withTx(db, async (tx) => {
      const d = (await tx.query("SELECT site_id, number, name FROM documents WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [id, u.tenantId])).rows[0];
      if (!d) throw notFound("Document");
      requireSite(u, d.site_id);
      await tx.query("DELETE FROM documents WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "document.deleted", entity: d.number, details: { name: d.name } });
      return { deleted: true };
    });
  });
}
