-- Public Enquiries, Demo Bookings & Careers Applications Table
CREATE TABLE IF NOT EXISTS public.public_enquiries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT DEFAULT '',
  organization TEXT DEFAULT '',
  interest TEXT NOT NULL DEFAULT 'Book Live Demo',
  volume TEXT DEFAULT '',
  message TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'RECEIVED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_public_enquiries_created_at
  ON public.public_enquiries (created_at DESC);
