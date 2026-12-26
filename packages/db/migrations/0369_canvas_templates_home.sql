ALTER TABLE canvas_designs
  DROP CONSTRAINT canvas_designs_kind_check,
  DROP CONSTRAINT canvas_designs_layout_check,
  ADD CONSTRAINT canvas_designs_kind_check
    CHECK (kind IN ('detail', 'list', 'form', 'print', 'templates', 'home')),
  ADD CONSTRAINT canvas_designs_layout_check
    CHECK ((kind IN ('detail', 'form', 'templates')) = (layout_id IS NOT NULL)),
  ADD COLUMN template_id uuid,
  ADD COLUMN home_subjects jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(home_subjects) = 'array'),
  ADD COLUMN home_description text NOT NULL DEFAULT '',
  ADD CHECK (template_id IS NULL OR kind = 'form'),
  ADD CHECK ((kind = 'home') = (module = 'Home')),
  ADD FOREIGN KEY (organization_id, template_id)
    REFERENCES canvas_designs (organization_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE UNIQUE INDEX canvas_template_name ON canvas_designs (organization_id, lower(name))
  WHERE kind = 'templates';
CREATE INDEX canvas_linked_forms ON canvas_designs (organization_id, template_id)
  WHERE template_id IS NOT NULL;

CREATE TABLE canvas_template_views (
  organization_id uuid NOT NULL,
  template_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 100),
  layout_id text NOT NULL CHECK (length(layout_id) BETWEEN 1 AND 200),
  draft jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(draft) = 'object'),
  saved boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, template_id, module, layout_id),
  FOREIGN KEY (organization_id, template_id) REFERENCES canvas_designs (organization_id, id)
    ON DELETE CASCADE
);

ALTER TABLE canvas_template_views OWNER TO crm_owner;
ALTER TABLE canvas_template_views ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON canvas_template_views TO crm_app
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_template_views TO crm_app;

-- Configuration copies and deployments write these rows without going through the editor.
CREATE FUNCTION public.check_canvas_kind_limit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE maximum integer;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.kind = NEW.kind THEN
    RETURN NEW;
  END IF;
  maximum := CASE NEW.kind WHEN 'templates' THEN 10 WHEN 'home' THEN 50 END;
  IF maximum IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('canvas:' || NEW.organization_id::text, 0));
    IF (SELECT count(*) FROM public.canvas_designs
        WHERE organization_id = NEW.organization_id AND kind = NEW.kind AND id <> NEW.id) >= maximum THEN
      RAISE EXCEPTION 'Canvas design limit exceeded' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.check_canvas_kind_limit() OWNER TO crm_owner;
CREATE TRIGGER canvas_kind_limit BEFORE INSERT OR UPDATE OF kind ON canvas_designs
  FOR EACH ROW EXECUTE FUNCTION public.check_canvas_kind_limit();
