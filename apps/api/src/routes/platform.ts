import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { requireAuth, requireStepUp } from "../plugins/auth.js";
import { forbidden, HttpError, notFound } from "../errors.js";

/**
 * Stokka's own staff area. Reviewers are named in PLATFORM_REVIEWER_EMAILS (comma separated) and sign in like anyone else; an empty list means nobody can
 * review. They see custom carrier connections from every company and approve or reject them; approving switches the connection on at once.
 */
export function platformRoutes(app: FastifyInstance, db: Db, reviewers: string[]) {
  const set = new Set(reviewers.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const reviewer = (req: Parameters<typeof requireAuth>[0]) => {
    const u = requireAuth(req);
    if (!set.has(u.email.toLowerCase())) throw forbidden("This area is for Stokka reviewers.");
    return u;
  };

  app.get("/platform/me", async (req) => ({ reviewer: set.has(requireAuth(req).email.toLowerCase()) }));

  app.get("/platform/carrier-requests", async (req) => {
    reviewer(req);
    const { status } = z.object({ status: z.enum(["pending", "approved", "rejected"]).optional() }).parse(req.query);
    const rows = (await db.query("SELECT * FROM platform_carrier_requests($1)", [status ?? null])).rows;
    return { requests: rows.map((r) => ({ id: r.id, company: r.tenant_name, companySlug: r.tenant_slug, name: r.name, catalogId: r.catalog_id, config: r.config, status: r.review_status, note: r.review_note, submittedAt: r.submitted_at, reviewedAt: r.reviewed_at, reviewedBy: r.reviewed_by })) };
  });

  app.post("/platform/carrier-requests/:id/review", async (req) => {
    const u = reviewer(req);
    requireStepUp(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ decision: z.enum(["approve", "reject"]), note: z.string().trim().max(500).optional() }).parse(req.body);
    if (b.decision === "reject" && !b.note) throw new HttpError(422, "note_required", "Say why it is rejected, so the customer can fix it.");
    const ok = (await db.query("SELECT platform_review_carrier($1,$2,$3,$4) AS ok", [id, b.decision === "approve", b.note ?? null, u.email])).rows[0].ok as boolean;
    if (!ok) throw notFound("Pending carrier request");
    return { status: b.decision === "approve" ? "approved" : "rejected" };
  });
}
