-- Forma Gym cloud data model. Apply with the Supabase CLI db push command.
-- Authentication credentials are deliberately kept in Supabase Auth, never here.

create extension if not exists pgcrypto;

do $$ begin
  create type public.member_role as enum ('admin', 'trainer', 'member');
exception when duplicate_object then null;
end $$;

create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  member_code text unique,
  email text,
  full_name text not null,
  phone text not null default '',
  age integer check (age is null or age between 1 and 120),
  gender text not null default '',
  branch_id uuid references public.branches(id) on delete set null,
  role public.member_role not null default 'member',
  is_active boolean not null default true,
  joining_date date not null default current_date,
  membership_start date,
  membership_expiry date,
  membership_plan text not null default 'Monthly',
  payment_status text not null default 'pending' check (payment_status in ('paid', 'pending', 'overdue')),
  profile_notes text not null default '',
  profile_photo_data text,
  legacy_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists members_email_case_insensitive
  on public.members (lower(email)) where email is not null;

create table if not exists public.health_reports (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  report_date date not null,
  session text not null check (session in ('morning', 'afternoon', 'evening')),
  metrics jsonb not null default '{}'::jsonb,
  notes text not null default '',
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, report_date, session)
);

create table if not exists public.muscle_groups (
  id smallint generated always as identity primary key,
  name text not null unique,
  sort_order smallint not null unique
);
insert into public.muscle_groups (name, sort_order) values
  ('Chest', 1), ('Back', 2), ('Shoulders', 3), ('Biceps', 4),
  ('Triceps', 5), ('Legs', 6), ('Abs', 7)
on conflict (name) do update set sort_order = excluded.sort_order;

create table if not exists public.workout_records (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  workout_date date not null,
  session text not null default 'morning' check (session in ('morning', 'afternoon', 'evening')),
  title text not null default 'Workout',
  notes text not null default '',
  exercises jsonb not null default '[]'::jsonb,
  muscle_group_names text[] not null default '{}',
  completed boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, workout_date, session)
);

create table if not exists public.workout_muscle_groups (
  workout_id uuid not null references public.workout_records(id) on delete cascade,
  muscle_group_id smallint not null references public.muscle_groups(id) on delete restrict,
  primary key (workout_id, muscle_group_id)
);

create table if not exists public.diet_entries (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  diet_date date not null,
  meal text not null check (meal in ('breakfast', 'lunch', 'snacks', 'dinner')),
  food_name text not null,
  quantity text not null default '',
  calories numeric(8,2) check (calories is null or calories >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.water_intake (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  intake_date date not null,
  amount_ml integer not null check (amount_ml >= 0 and amount_ml <= 50000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, intake_date)
);

-- Named read collections keep the daily sessions and meal categories explicit
-- while retaining one normalized, conflict-safe source table for each feature.
create or replace view public.morning_sessions with (security_invoker = true) as
  select * from public.health_reports where session = 'morning';
create or replace view public.afternoon_sessions with (security_invoker = true) as
  select * from public.health_reports where session = 'afternoon';
create or replace view public.evening_sessions with (security_invoker = true) as
  select * from public.health_reports where session = 'evening';
create or replace view public.breakfast_entries with (security_invoker = true) as
  select * from public.diet_entries where meal = 'breakfast';
create or replace view public.lunch_entries with (security_invoker = true) as
  select * from public.diet_entries where meal = 'lunch';
create or replace view public.snack_entries with (security_invoker = true) as
  select * from public.diet_entries where meal = 'snacks';
create or replace view public.dinner_entries with (security_invoker = true) as
  select * from public.diet_entries where meal = 'dinner';

-- Existing functionality is retained in cloud tables although the old Progress
-- screen is intentionally not part of the new member navigation.
create table if not exists public.member_attendance (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  attendance_date date not null,
  status text not null check (status in ('present', 'absent', 'late')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, attendance_date)
);

create table if not exists public.member_schedules (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  weekday text not null,
  workout text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  measured_on date not null,
  weight_kg numeric(7,2),
  measurements jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.progress_photos (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  photo_date date not null,
  image_data text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.monthly_report_comments (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  report_month date not null check (date_trunc('month', report_month)::date = report_month),
  comment_text text not null check (length(trim(comment_text)) > 0),
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists health_reports_member_date on public.health_reports(member_id, report_date desc);
create index if not exists workout_records_member_date on public.workout_records(member_id, workout_date desc);
create index if not exists diet_entries_member_date on public.diet_entries(member_id, diet_date desc);
create index if not exists water_intake_member_date on public.water_intake(member_id, intake_date desc);
create index if not exists monthly_comments_member_month on public.monthly_report_comments(member_id, report_month desc);

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.sync_workout_muscle_groups()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.workout_muscle_groups where workout_id = new.id;
  insert into public.workout_muscle_groups (workout_id, muscle_group_id)
  select new.id, id
  from public.muscle_groups
  where name = any(new.muscle_group_names);
  return new;
end;
$$;

create or replace function public.set_comment_author()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.author_id is null then new.author_id = auth.uid(); end if;
  select coalesce(full_name, '') into new.author_name
  from public.members where auth_user_id = new.author_id;
  return new;
end;
$$;

create or replace function public.handle_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.members
  set auth_user_id = new.id, email = coalesce(new.email, email), updated_at = now()
  where auth_user_id is null and new.email is not null and lower(email) = lower(new.email);
  if not found then
    insert into public.members (auth_user_id, email, full_name)
    values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)));
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users for each row execute procedure public.handle_auth_user();

do $$ declare target text;
begin
  foreach target in array array[
    'members', 'health_reports', 'workout_records', 'diet_entries', 'water_intake',
    'member_attendance', 'member_schedules', 'monthly_report_comments'
  ] loop
    execute format('drop trigger if exists %I on public.%I', 'touch_' || target, target);
    execute format('create trigger %I before update on public.%I for each row execute procedure public.touch_updated_at()', 'touch_' || target, target);
  end loop;
end $$;

drop trigger if exists sync_workout_groups on public.workout_records;
create trigger sync_workout_groups
  after insert or update of muscle_group_names on public.workout_records
  for each row execute procedure public.sync_workout_muscle_groups();

drop trigger if exists set_monthly_comment_author on public.monthly_report_comments;
create trigger set_monthly_comment_author
  before insert or update on public.monthly_report_comments
  for each row execute procedure public.set_comment_author();

-- These report views are derived from live source records, so they can never
-- become stale when a member saves an entry. The first range is partial and
-- every later range is Monday through Sunday.
create or replace view public.weekly_reports with (security_invoker = true) as
  select m.id as member_id, m.joining_date as start_date,
         least(current_date, m.joining_date + ((7 - extract(dow from m.joining_date)::integer) % 7)) as end_date
  from public.members m
  where m.joining_date <= current_date
  union all
  select m.id, d::date, least(current_date, (d::date + 6))
  from public.members m
  cross join lateral generate_series(
    date_trunc('week', m.joining_date)::date + 7,
    current_date,
    interval '1 week'
  ) d;

create or replace view public.monthly_reports with (security_invoker = true) as
  select m.id as member_id, date_trunc('month', d)::date as report_month
  from public.members m
  cross join lateral generate_series(
    date_trunc('month', m.joining_date)::date,
    date_trunc('month', current_date)::date,
    interval '1 month'
  ) d;

create or replace function public.current_member_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.members where auth_user_id = auth.uid() limit 1
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members
    where auth_user_id = auth.uid() and is_active and role in ('admin', 'trainer')
  )
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members
    where auth_user_id = auth.uid() and is_active and role = 'admin'
  )
$$;

grant usage on schema public to authenticated;
grant select on public.muscle_groups to authenticated;
grant select on public.weekly_reports, public.monthly_reports,
  public.morning_sessions, public.afternoon_sessions, public.evening_sessions,
  public.breakfast_entries, public.lunch_entries, public.snack_entries,
  public.dinner_entries to authenticated;
grant execute on function public.current_member_id(), public.is_staff(), public.is_admin() to authenticated;

alter table public.branches enable row level security;
alter table public.members enable row level security;
alter table public.health_reports enable row level security;
alter table public.muscle_groups enable row level security;
alter table public.workout_records enable row level security;
alter table public.workout_muscle_groups enable row level security;
alter table public.diet_entries enable row level security;
alter table public.water_intake enable row level security;
alter table public.member_attendance enable row level security;
alter table public.member_schedules enable row level security;
alter table public.body_measurements enable row level security;
alter table public.progress_photos enable row level security;
alter table public.monthly_report_comments enable row level security;

create policy "staff manage branches" on public.branches for all to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy "authenticated read branches" on public.branches for select to authenticated using (true);
create policy "authenticated read muscle groups" on public.muscle_groups for select to authenticated using (true);

create policy "members read permitted profiles" on public.members for select to authenticated
  using (id = public.current_member_id() or public.is_staff());
create policy "admins manage profiles" on public.members for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "read own or staff health" on public.health_reports for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff health" on public.health_reports for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());

create policy "read own or staff workouts" on public.workout_records for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff workouts" on public.workout_records for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());
create policy "read own or staff workout groups" on public.workout_muscle_groups for select to authenticated
  using (exists (select 1 from public.workout_records w where w.id = workout_id and (w.member_id = public.current_member_id() or public.is_staff())));

create policy "read own or staff diet" on public.diet_entries for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff diet" on public.diet_entries for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());

create policy "read own or staff water" on public.water_intake for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff water" on public.water_intake for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());

create policy "read own or staff attendance" on public.member_attendance for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff attendance" on public.member_attendance for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());
create policy "read own or staff schedules" on public.member_schedules for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff schedules" on public.member_schedules for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());
create policy "read own or staff measurements" on public.body_measurements for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff measurements" on public.body_measurements for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());
create policy "read own or staff progress photos" on public.progress_photos for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "write own or staff progress photos" on public.progress_photos for all to authenticated
  using (member_id = public.current_member_id() or public.is_staff())
  with check (member_id = public.current_member_id() or public.is_staff());

create policy "read own or staff monthly comments" on public.monthly_report_comments for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff());
create policy "staff write monthly comments" on public.monthly_report_comments for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

alter table public.branches replica identity full;
alter table public.members replica identity full;
alter table public.health_reports replica identity full;
alter table public.workout_records replica identity full;
alter table public.diet_entries replica identity full;
alter table public.water_intake replica identity full;
alter table public.monthly_report_comments replica identity full;
alter publication supabase_realtime add table public.members, public.health_reports,
  public.workout_records, public.diet_entries, public.water_intake, public.monthly_report_comments;
