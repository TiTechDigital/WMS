-- Changes the assistant prepares now need an Admin's approval (unless an Admin prepared them themselves).
ALTER TABLE ai_actions DROP CONSTRAINT IF EXISTS ai_actions_status_check;
ALTER TABLE ai_actions ADD CONSTRAINT ai_actions_status_check CHECK (status IN ('proposed','pending_approval','executed','cancelled','failed','rejected'));
ALTER TABLE ai_actions ADD COLUMN submitted_at timestamptz;
ALTER TABLE ai_actions ADD COLUMN decided_by uuid REFERENCES users(id);
ALTER TABLE ai_actions ADD COLUMN decision_note text;
CREATE INDEX ai_actions_pending ON ai_actions(tenant_id, submitted_at) WHERE status = 'pending_approval';
