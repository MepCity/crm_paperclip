-- Documents module (ADR 0008, Addendum B). Bytes live in the private blob store; these tables
-- hold everything else.

-- Catalogue of private bytes that are not record attachments. A row is written before its bytes
-- and removed after them, so an interrupted upload or deletion can always be finished later.
CREATE TABLE content_blobs (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  state text NOT NULL CHECK (state IN ('pending', 'ready', 'purging')),
  byte_size bigint,
  sha256 text,
  media_type text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK (state <> 'ready' OR (byte_size > 0 AND sha256 IS NOT NULL AND media_type IS NOT NULL))
);
CREATE INDEX content_blobs_unfinished_idx ON content_blobs (organization_id, state, created_at)
  WHERE state <> 'ready';

-- A node without a parent is a team folder; its owner is the folder administrator.
CREATE TABLE document_nodes (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  parent_id uuid,
  kind text NOT NULL CHECK (kind IN ('folder', 'file')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  -- No membership reference: files stay when the person leaves the organization.
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  modified_by uuid NOT NULL,
  modified_at timestamptz NOT NULL DEFAULT now(),
  -- Set only on the item a person moved to Trash; its descendants are hidden through it.
  trashed_at timestamptz,
  trashed_by uuid,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, parent_id) REFERENCES document_nodes (organization_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (kind = 'folder' OR parent_id IS NOT NULL),
  CHECK ((trashed_at IS NULL) = (trashed_by IS NULL))
);
CREATE UNIQUE INDEX document_nodes_live_name ON document_nodes (organization_id, parent_id, lower(name))
  WHERE trashed_at IS NULL AND parent_id IS NOT NULL;
CREATE INDEX document_nodes_children_idx ON document_nodes (organization_id, parent_id);
CREATE INDEX document_nodes_roots_idx ON document_nodes (organization_id, created_by) WHERE parent_id IS NULL;
CREATE INDEX document_nodes_trash_idx ON document_nodes (organization_id, trashed_at) WHERE trashed_at IS NOT NULL;

-- Immutable versions; the highest sequence is the current one.
CREATE TABLE document_versions (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  node_id uuid NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  blob_id uuid NOT NULL,
  restored_from integer,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, node_id, sequence),
  FOREIGN KEY (organization_id, node_id) REFERENCES document_nodes (organization_id, id),
  FOREIGN KEY (organization_id, blob_id) REFERENCES content_blobs (organization_id, id)
);
CREATE INDEX document_versions_blob_idx ON document_versions (organization_id, blob_id);

CREATE TABLE document_shares (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  node_id uuid NOT NULL,
  user_id uuid,
  role_id uuid,
  level text NOT NULL CHECK (level IN ('view', 'edit', 'admin')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  CHECK ((user_id IS NULL) <> (role_id IS NULL)),
  FOREIGN KEY (organization_id, node_id) REFERENCES document_nodes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, role_id) REFERENCES access_roles (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX document_shares_node_user ON document_shares (organization_id, node_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX document_shares_node_role ON document_shares (organization_id, node_id, role_id) WHERE role_id IS NOT NULL;
CREATE INDEX document_shares_user_idx ON document_shares (organization_id, user_id);
CREATE INDEX document_shares_role_idx ON document_shares (organization_id, role_id);

ALTER TABLE content_blobs OWNER TO crm_owner;
ALTER TABLE document_nodes OWNER TO crm_owner;
ALTER TABLE document_versions OWNER TO crm_owner;
ALTER TABLE document_shares OWNER TO crm_owner;

ALTER TABLE content_blobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_shares ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON content_blobs TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON document_nodes TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON document_versions TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY tenant_isolation ON document_shares TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON content_blobs TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON document_nodes TO crm_app;
GRANT SELECT, INSERT, DELETE ON document_versions TO crm_app;
GRANT SELECT, INSERT, DELETE ON document_shares TO crm_app;
