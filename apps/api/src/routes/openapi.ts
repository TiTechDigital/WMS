/** The public API described as OpenAPI 3.0, served at GET /v1/openapi.json for customers' developers and code generators. */
export function openApi(events: readonly string[]) {
  const sec = [{ bearer: [] }];
  const err = { description: "Error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
  const ok = (schema: object = { type: "object" }) => ({ "200": { description: "OK", content: { "application/json": { schema } } }, "401": err, "403": err });
  const site = { name: "site", in: "query", schema: { type: "string" }, description: "Site code or id. Optional when the key is tied to one site or the company has one site." };
  const idem = { name: "Idempotency-Key", in: "header", schema: { type: "string", minLength: 8, maxLength: 80 }, description: "Repeat a POST safely: the same key and body returns the first answer." };
  const limit = { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } };
  const line = { type: "object", required: ["quantity"], properties: { sku: { type: "string" }, gtin: { type: "string", pattern: "^\\d{8,14}$" }, quantity: { type: "integer", minimum: 1 } }, description: "Give sku or gtin." };
  return {
    openapi: "3.0.3",
    info: { title: "Stokka API", version: "1.0.0", description: "Authenticate with `Authorization: Bearer stk_live_...`. Keys carry scopes and can be limited to one site. Webhook deliveries are signed: `X-Stokka-Signature: sha256=HMAC_SHA256(secret, \"<X-Stokka-Timestamp>.<body>\")`." },
    servers: [{ url: "/" }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
      schemas: {
        Error: { type: "object", properties: { error: { type: "string" }, message: { type: "string" } } },
        OrderLine: line,
        Order: { type: "object", required: ["number", "lines"], properties: { number: { type: "string", maxLength: 40 }, customer: { type: "string" }, carrier: { type: "string" }, shipTo: { type: "object" }, lines: { type: "array", items: line } } },
        WebhookEvent: { type: "string", enum: events },
      },
    },
    security: sec,
    paths: {
      "/v1/me": { get: { summary: "The key and the sites it can reach", responses: ok() } },
      "/v1/products": { get: { summary: "List products (scope products:read)", parameters: [limit, { name: "after", in: "query", schema: { type: "string" } }, { name: "q", in: "query", schema: { type: "string" } }], responses: ok() } },
      "/v1/products/{sku}": {
        get: { summary: "One product", responses: ok() },
        put: { summary: "Create or update a product by SKU (scope products:write)", responses: ok() },
      },
      "/v1/inventory": { get: { summary: "Stock per SKU: onHand, reserved, available, onHold (scope stock:read)", parameters: [site, limit, { name: "sku", in: "query", schema: { type: "string" } }, { name: "after", in: "query", schema: { type: "string" } }], responses: ok() } },
      "/v1/orders": {
        get: { summary: "List orders, newest first (scope orders:read)", parameters: [site, limit, { name: "status", in: "query", schema: { type: "string", enum: ["new", "allocated", "picked", "shipped", "cancelled", "open"] } }, { name: "cursor", in: "query", schema: { type: "string" } }], responses: ok() },
        post: { summary: "Create an order (scope orders:write)", parameters: [site, idem], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } }, responses: { "201": { description: "Created" }, "409": err, "422": err } },
      },
      "/v1/orders/{number}": { get: { summary: "One order with its status", responses: ok() } },
      "/v1/orders/{number}/cancel": { post: { summary: "Cancel an order that is not shipped and has no picking started (scope orders:write)", responses: ok() } },
      "/v1/inbound": {
        get: { summary: "Inbound orders / ASNs (scope inbound:read)", parameters: [site, limit], responses: ok() },
        post: { summary: "Announce an inbound delivery (scope inbound:write)", parameters: [site, idem], responses: { "201": { description: "Created" }, "409": err, "422": err } },
      },
      "/v1/shipments": { get: { summary: "Shipments with cartons and tracking (scope shipments:read)", parameters: [site, limit, { name: "order", in: "query", schema: { type: "string" } }], responses: ok() } },
      "/v1/shipments/{number}": { get: { summary: "One shipment", responses: ok() } },
      "/v1/shipments/{number}/events": { get: { summary: "Tracking events of a shipment", responses: ok() } },
      "/v1/webhooks": {
        get: { summary: "Your webhook subscriptions (scope webhooks:manage)", responses: ok() },
        post: { summary: "Subscribe a URL to events; the signing secret is returned once", requestBody: { content: { "application/json": { schema: { type: "object", required: ["name", "url", "events"], properties: { name: { type: "string" }, url: { type: "string", format: "uri" }, events: { type: "array", items: { $ref: "#/components/schemas/WebhookEvent" } } } } } } }, responses: { "201": { description: "Created" }, "422": err } },
      },
      "/v1/webhooks/{id}": { delete: { summary: "Remove a subscription", responses: ok() } },
      "/v1/edi/messages": { post: { summary: "Send an EDIFACT interchange (ORDERS). Content-Type application/edifact or text/plain (scope edi:write)", requestBody: { content: { "application/edifact": { schema: { type: "string" } } } }, responses: { "201": { description: "Processed" }, "200": { description: "Already received" }, "422": err } } },
      "/v1/edi/outbox": { get: { summary: "EDIFACT messages waiting for you, e.g. DESADV (scope edi:read)", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["pending", "sent"] } }], responses: ok() } },
      "/v1/edi/outbox/{id}/ack": { post: { summary: "Confirm you collected a message (scope edi:write)", responses: ok() } },
    },
  };
}
