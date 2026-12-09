-- Labels and documents a company designs itself, in millimetres. Many per kind, one of them the default.
-- Barcode formats are reusable barcode settings ("pallet SSCC") a designer can drop on any label.
CREATE TABLE print_designs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('location','lpn','receipt','item','packing_slip','delivery_note','barcode_format')),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  design     jsonb NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, name)
);
CREATE UNIQUE INDEX print_designs_one_default ON print_designs(tenant_id, kind) WHERE is_default;
CREATE INDEX print_designs_tenant_kind ON print_designs(tenant_id, kind);
