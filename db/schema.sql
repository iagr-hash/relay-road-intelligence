CREATE TABLE IF NOT EXISTS relay_trips (
  id text PRIMARY KEY,
  rider_id text NOT NULL,
  driver_id text,
  state text NOT NULL CHECK (state IN ('searching','assigned','arrived','in_progress','completed','cancelled')),
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS relay_trips_rider_idx ON relay_trips (rider_id);
CREATE INDEX IF NOT EXISTS relay_trips_updated_idx ON relay_trips (updated_at DESC);
