CREATE TABLE IF NOT EXISTS public.flood_history (
  reported_at timestamptz NOT NULL,
  intersection text NOT NULL,
  agency text NOT NULL,
  latitude double precision NOT NULL CHECK(latitude BETWEEN -2.40 AND -1.95),
  longitude double precision NOT NULL CHECK(longitude BETWEEN -80.15 AND -79.80),
  source_url text NOT NULL CHECK(source_url LIKE 'https://%'),
  corroboration_url text NOT NULL CHECK(corroboration_url LIKE 'https://%'),
  PRIMARY KEY (reported_at, intersection)
);
ALTER TABLE public.flood_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.flood_history FROM PUBLIC, anon, authenticated;
