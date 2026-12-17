BEGIN;
SELECT pg_advisory_xact_lock(812391);
CREATE TABLE IF NOT EXISTS public.reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('red','yellow','green','blue','purple')),
 latitude double precision NOT NULL CHECK(latitude BETWEEN -2.40 AND -1.95),
 longitude double precision NOT NULL CHECK(longitude BETWEEN -80.15 AND -79.80),
 description text NOT NULL DEFAULT '' CHECK(char_length(description)<=280),
 photo_path text,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '6 hours'
);
CREATE INDEX IF NOT EXISTS reports_expiry_idx ON public.reports(expires_at);
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS consent_version text;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS photo_consent boolean;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reports FROM anon, authenticated;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('report-photos','report-photos',false,2097152,ARRAY['image/webp'])
ON CONFLICT(id) DO UPDATE SET public=false,file_size_limit=2097152,allowed_mime_types=ARRAY['image/webp'];
DO $$ BEGIN
 IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='reports' AND column_name IN ('id','kind','latitude','longitude','description','photo_path','created_at','expires_at')) <> 8 THEN RAISE EXCEPTION 'Esquema reports incompatible; requiere migracion'; END IF;
END $$;
CREATE INDEX IF NOT EXISTS reports_recent_idx ON public.reports(created_at DESC);
CREATE INDEX IF NOT EXISTS reports_nearby_idx ON public.reports(kind,latitude,longitude,created_at DESC);
CREATE TABLE IF NOT EXISTS public.report_feedback (
 report_id uuid REFERENCES public.reports(id) ON DELETE CASCADE,
 actor text NOT NULL,
 action text NOT NULL CHECK(action IN ('confirm','flag')),
 PRIMARY KEY(report_id,actor)
);
ALTER TABLE public.report_feedback ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS feedback_confirmed_idx ON public.report_feedback(report_id) WHERE action='confirm';
REVOKE ALL ON public.report_feedback FROM anon, authenticated;
CREATE OR REPLACE FUNCTION public.guayaquil_map_changed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 PERFORM pg_notify('guayaquil_changes','');
 RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.guayaquil_map_changed() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guayaquil_report_event AFTER INSERT OR UPDATE ON public.reports
FOR EACH STATEMENT EXECUTE FUNCTION public.guayaquil_map_changed();
CREATE OR REPLACE TRIGGER guayaquil_feedback_event AFTER INSERT OR UPDATE ON public.report_feedback
FOR EACH STATEMENT EXECUTE FUNCTION public.guayaquil_map_changed();
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
 id bigserial PRIMARY KEY,
 endpoint text NOT NULL UNIQUE,
 auth text NOT NULL,
 p256dh text NOT NULL
);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM anon, authenticated;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS outcome text CHECK(outcome IN ('resolved','expired','discarded')),
 ADD COLUMN IF NOT EXISTS close_hash text,
 ADD COLUMN IF NOT EXISTS extended boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS reminder_id bigint REFERENCES public.push_subscriptions(id) ON DELETE SET NULL,
 ADD COLUMN IF NOT EXISTS remind_at timestamptz;
ALTER TABLE public.report_feedback ADD COLUMN IF NOT EXISTS voted_at timestamptz;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.report_feedback'::regclass AND conname='feedback_vote_check') THEN
   ALTER TABLE public.report_feedback DROP CONSTRAINT IF EXISTS report_feedback_action_check;
   ALTER TABLE public.report_feedback ADD CONSTRAINT feedback_vote_check CHECK(action IN ('confirm','flag','clear'));
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS reports_pending_idx ON public.reports(expires_at) WHERE outcome IS NULL;
CREATE INDEX IF NOT EXISTS reports_reminder_idx ON public.reports(remind_at) WHERE reminder_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS push_auth_idx ON public.push_subscriptions(auth);
CREATE TABLE IF NOT EXISTS public.flood_cells (
 hour_at timestamptz NOT NULL,lat100 integer NOT NULL,lng100 integer NOT NULL,
 kind text NOT NULL CHECK(kind IN ('red','yellow')),outcome text NOT NULL CHECK(outcome IN ('expired','resolved')),
 total integer NOT NULL,PRIMARY KEY(hour_at,lat100,lng100,kind,outcome)
);
CREATE TABLE IF NOT EXISTS public.report_totals (
 day_ec date NOT NULL,kind text NOT NULL,outcome text NOT NULL,total integer NOT NULL,
 PRIMARY KEY(day_ec,kind,outcome)
);
ALTER TABLE public.flood_cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.flood_cells,public.report_totals FROM PUBLIC,anon,authenticated;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS reports_archive_idx ON public.reports(expires_at) WHERE NOT archived;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS submission_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS reports_submission_idx ON public.reports(submission_hash) WHERE submission_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.push_jobs (
 report_id uuid REFERENCES public.reports(id) ON DELETE CASCADE,
 subscriber_id bigint REFERENCES public.push_subscriptions(id) ON DELETE CASCADE,
 reminder boolean NOT NULL,
 attempts integer NOT NULL DEFAULT 0,
 available_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(report_id,subscriber_id,reminder)
);
CREATE INDEX IF NOT EXISTS push_due_idx ON public.push_jobs(available_at);
ALTER TABLE public.push_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_jobs FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS reports_pages_idx ON public.reports(created_at DESC,id DESC) WHERE outcome IS NULL;
COMMIT;
