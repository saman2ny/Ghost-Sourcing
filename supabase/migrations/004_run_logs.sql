-- Persist per-run execution logs / run history for dashboard visibility.
create table if not exists public.candidate_run_logs (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates(id) on delete cascade,
  module text not null check (module in ('naukri','indeed')),
  run_ref text not null,
  status text not null default 'RUNNING',
  started_at timestamptz not null default now(),
  finished_at timestamptz null,
  current_step text null,
  error_message text null,
  error_stack text null,
  scout_stats jsonb not null default '{}'::jsonb,
  steps jsonb not null default '[]'::jsonb,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_candidate_run_logs_candidate_created
  on public.candidate_run_logs(candidate_id, created_at desc);
create index if not exists idx_candidate_run_logs_run_ref
  on public.candidate_run_logs(run_ref);
create unique index if not exists uq_candidate_run_logs_candidate_module_ref
  on public.candidate_run_logs(candidate_id, module, run_ref);

create or replace function public.set_candidate_run_logs_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_candidate_run_logs_updated_at on public.candidate_run_logs;
create trigger trg_candidate_run_logs_updated_at
before update on public.candidate_run_logs
for each row execute function public.set_candidate_run_logs_updated_at();
