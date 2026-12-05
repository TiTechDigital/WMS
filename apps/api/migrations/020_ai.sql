-- Stokka AI: per-company switch, conversations, usage (tokens and cost) and proposed actions awaiting a person's confirmation.
CREATE TABLE tenant_ai_settings (
  tenant_id          uuid PRIMARY KEY REFERENCES tenants(id),
  enabled            boolean NOT NULL DEFAULT false,
  model              text,
  daily_token_budget integer CHECK (daily_token_budget IS NULL OR daily_token_budget >= 0),
  updated_by         uuid REFERENCES users(id),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  site_id    uuid,
  title      text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id)
);
CREATE INDEX ai_conversations_user ON ai_conversations(tenant_id, user_id, updated_at DESC);

-- Only what a person sees is kept: their question, the answer, which tools were used and the sources shown.
CREATE TABLE ai_messages (
  id              bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL,
  tenant_id       uuid NOT NULL,
  role            text NOT NULL CHECK (role IN ('user','assistant')),
  content         text NOT NULL,
  tools           jsonb NOT NULL DEFAULT '[]',
  sources         jsonb NOT NULL DEFAULT '[]',
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, tenant_id) REFERENCES ai_conversations(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX ai_messages_conversation ON ai_messages(conversation_id, id);

CREATE TABLE ai_usage (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  user_id       uuid NOT NULL REFERENCES users(id),
  model         text NOT NULL,
  input_tokens  integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost_usd      numeric(14,8),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_usage_tenant_day ON ai_usage(tenant_id, created_at);

-- A change the assistant proposes. Nothing happens until the same person confirms it; the hash ties the confirmation to exactly what was shown.
CREATE TABLE ai_actions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  user_id         uuid NOT NULL REFERENCES users(id),
  site_id         uuid NOT NULL,
  conversation_id uuid,
  kind            text NOT NULL CHECK (kind IN ('transfer','replenishment','purchase_draft')),
  summary         text NOT NULL,
  payload         jsonb NOT NULL,
  preview         jsonb NOT NULL DEFAULT '{}',
  payload_hash    text NOT NULL,
  status          text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','executed','cancelled','failed')),
  result          jsonb,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  decided_at      timestamptz
);
CREATE INDEX ai_actions_user ON ai_actions(tenant_id, user_id, created_at DESC);

-- Drafts of purchase orders prepared by the assistant (nothing is sent to a supplier).
CREATE TABLE purchase_drafts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  site_id    uuid NOT NULL,
  number     text NOT NULL,
  supplier   text NOT NULL DEFAULT '',
  note       text NOT NULL DEFAULT '',
  lines      jsonb NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number)
);
