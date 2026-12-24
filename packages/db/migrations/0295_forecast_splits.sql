-- A revenue forecast can count the shares of a deal split instead of the owner alone.
ALTER TABLE forecast_settings ADD COLUMN split text NOT NULL DEFAULT 'none'
  CHECK (split IN ('none', 'revenue', 'overlay'));
ALTER TABLE forecasts ADD COLUMN split text NOT NULL DEFAULT 'none'
  CHECK (split IN ('none', 'revenue', 'overlay'));
