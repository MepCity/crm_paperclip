-- One-time links an administrator creates and hands to a person who forgot the password. Like an
-- invitation, a link is looked up by its hash before any organization is known, so this is an
-- identity table: only the auth side of the server reads it, never the CRM role.
CREATE TABLE password_reset_links (
  id uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issued_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- SHA-256 of the token; the token itself is stored nowhere.
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  -- Replaced by a newer link, or void because the password was changed another way.
  revoked_at timestamptz
);
CREATE INDEX password_reset_links_user_idx ON password_reset_links (user_id, created_at DESC);
CREATE INDEX password_reset_links_issuer_idx ON password_reset_links (issued_by, created_at DESC);

ALTER TABLE password_reset_links OWNER TO crm_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON password_reset_links TO crm_auth;
