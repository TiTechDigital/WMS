-- What each person sees. The role gives a default set of screens; these two lists adjust it for one person.
ALTER TABLE users
  ADD COLUMN extra_modules  text[]  NOT NULL DEFAULT '{}',
  ADD COLUMN hidden_modules text[]  NOT NULL DEFAULT '{}',
  -- false from the moment an Admin invites someone until they choose their own password.
  ADD COLUMN password_set   boolean NOT NULL DEFAULT true,
  ADD COLUMN created_by     uuid REFERENCES users(id) ON DELETE SET NULL;
