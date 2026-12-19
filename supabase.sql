-- Compatible with the schema already created in the SAFD project.
-- Run only if you need to reapply/verify policies; this does not drop data.

create table if not exists public.hydrants (
  id uuid primary key default gen_random_uuid(),
  code text,
  zone text not null,
  location_label text,
  x double precision not null,
  y double precision not null,
  z double precision default 0,
  status text not null default 'operational'
    check (status in ('operational', 'damaged', 'out_of_service')),
  notes text,
  created_at timestamptz default now()
);

create table if not exists public.hydrant_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create or replace function public.is_hydrant_admin()
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.hydrant_admins
    where user_id = (select auth.uid())
  );
$$;

alter table public.hydrants enable row level security;
alter table public.hydrant_admins enable row level security;

drop policy if exists "Anyone can view hydrants" on public.hydrants;
drop policy if exists "Anyone can add hydrants" on public.hydrants;
drop policy if exists "Admins can update hydrants" on public.hydrants;
drop policy if exists "Admins can delete hydrants" on public.hydrants;

create policy "Anyone can view hydrants" on public.hydrants
  for select to anon, authenticated using (true);
create policy "Anyone can add hydrants" on public.hydrants
  for insert to anon, authenticated with check (true);
create policy "Admins can update hydrants" on public.hydrants
  for update to authenticated using (public.is_hydrant_admin())
  with check (public.is_hydrant_admin());
create policy "Admins can delete hydrants" on public.hydrants
  for delete to authenticated using (public.is_hydrant_admin());

create index if not exists hydrants_zone_idx on public.hydrants(zone);
create index if not exists hydrants_created_at_idx on public.hydrants(created_at);
