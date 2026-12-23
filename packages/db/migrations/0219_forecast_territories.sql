-- What the rows of forecasts are: roles with their people, or territories with theirs (ADR 0040).
ALTER TABLE forecast_settings ADD COLUMN hierarchy text NOT NULL DEFAULT 'roles'
  CHECK (hierarchy IN ('roles', 'territories'));
ALTER TABLE forecasts ADD COLUMN hierarchy text NOT NULL DEFAULT 'roles'
  CHECK (hierarchy IN ('roles', 'territories'));

-- A person can be in several territories: "user:<user id>@<territory id>".
ALTER TABLE forecast_targets DROP CONSTRAINT forecast_targets_node_check;
ALTER TABLE forecast_targets ADD CONSTRAINT forecast_targets_node_check
  CHECK (length(node) BETWEEN 1 AND 100);
