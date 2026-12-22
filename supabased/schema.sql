-- ============================================================
-- schema.sql — Supabase SQL Editor (run once, re-runnable)
-- v2: people types, subjects, enrollment, schedules, sessions
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------
-- 1) TABLES
-- ------------------------------------------------------------

-- admin auth profile (from earlier build)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  role text not null default 'user' check (role in ('admin','dean','teacher','user')),
  department text,
  person_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- people
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  student_no text,
  department text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- v2 people columns
alter table public.people add column if not exists person_type text not null default 'student';
alter table public.people add column if not exists course text;
alter table public.people add column if not exists year_level text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'people_person_type_check'
  ) then
    alter table public.people
      add constraint people_person_type_check
      check (person_type in ('student','teacher','dean'));
  end if;
end $$;

create index if not exists idx_people_type on public.people(person_type);

-- v3 profile roles / staff linkage (safe for databases created by an older schema)
alter table public.profiles add column if not exists department text;
alter table public.profiles add column if not exists person_id uuid;
alter table public.profiles add column if not exists active boolean not null default true;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin','dean','teacher','user'));

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_person_id_fkey'
  ) then
    alter table public.profiles
      add constraint profiles_person_id_fkey
      foreign key (person_id) references public.people(id) on delete set null;
  end if;
end $$;

create index if not exists idx_profiles_role on public.profiles(role);
create index if not exists idx_profiles_person on public.profiles(person_id);
create unique index if not exists uq_profiles_person
  on public.profiles(person_id) where person_id is not null;

-- rfid cards — one UID belongs to exactly one person
create table if not exists public.rfid_cards (
  id uuid primary key default gen_random_uuid(),
  card_uid text not null unique,
  person_id uuid not null references public.people(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists idx_rfid_person on public.rfid_cards(person_id);
create index if not exists idx_rfid_uid_ci on public.rfid_cards (upper(card_uid));

-- devices (each ESP32 gets one row)
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  secret_hash text not null unique,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

-- subjects
create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  department text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists idx_subjects_code_ci on public.subjects (upper(code));

-- safety net for a partially-created / older subjects table
alter table public.subjects add column if not exists department text;
alter table public.subjects add column if not exists active boolean not null default true;

-- subject enrollment — exactly one teacher, many students
create table if not exists public.subject_enrollments (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  role text not null check (role in ('teacher','student')),
  created_at timestamptz not null default now(),
  unique (subject_id, person_id)
);
create index if not exists idx_enroll_subject on public.subject_enrollments(subject_id);
create index if not exists idx_enroll_person on public.subject_enrollments(person_id);
create unique index if not exists uq_subject_one_teacher
  on public.subject_enrollments(subject_id)
  where role = 'teacher';

-- schedules
create table if not exists public.schedules (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  teacher_id uuid references public.people(id) on delete set null,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  time_in time not null,
  time_out time not null,
  room text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint schedule_time_order check (time_out > time_in)
);
create index if not exists idx_sched_day on public.schedules(day_of_week, time_in);
create index if not exists idx_sched_teacher on public.schedules(teacher_id);
create index if not exists idx_sched_subject on public.schedules(subject_id);

-- safety net for a partially-created / older schedules table
alter table public.schedules add column if not exists teacher_id uuid references public.people(id) on delete set null;
alter table public.schedules add column if not exists room text;
alter table public.schedules add column if not exists active boolean not null default true;
alter table public.schedules add column if not exists created_at timestamptz not null default now();

-- one attendance session per schedule per day
create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.schedules(id) on delete cascade,
  session_date date not null default current_date,
  opened_by uuid references public.people(id) on delete set null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  status text not null default 'open' check (status in ('open','closed')),
  mode text not null default 'in' check (mode in ('in','out')),
  mode_changed_at timestamptz,
  mode_changed_by uuid references public.people(id) on delete set null,
  closed_by uuid references public.people(id) on delete set null,
  unique (schedule_id, session_date)
);

-- safety net for older/partial tables
alter table public.attendance_sessions add column if not exists mode text;
alter table public.attendance_sessions add column if not exists mode_changed_at timestamptz;
alter table public.attendance_sessions add column if not exists mode_changed_by uuid references public.people(id) on delete set null;
alter table public.attendance_sessions add column if not exists closed_by uuid references public.people(id) on delete set null;

update public.attendance_sessions set mode = 'in' where mode is null;
alter table public.attendance_sessions alter column mode set default 'in';
alter table public.attendance_sessions alter column mode set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'attendance_sessions_mode_check') then
    alter table public.attendance_sessions add constraint attendance_sessions_mode_check check (mode in ('in','out'));
  end if;
end $$;
create index if not exists idx_sessions_date on public.attendance_sessions(session_date desc);
create index if not exists idx_sessions_schedule on public.attendance_sessions(schedule_id);

-- attendance
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  person_id uuid not null references public.people(id),
  card_id uuid references public.rfid_cards(id),
  device_id uuid references public.devices(id),
  scanned_at timestamptz not null default now(),
  status text not null default 'ok' check (status in ('ok','duplicate','inactive','unregistered')),
  record_type text not null default 'in' check (record_type in ('in','out'))
);

-- v2 attendance links
alter table public.attendance add column if not exists subject_id uuid references public.subjects(id) on delete set null;
alter table public.attendance add column if not exists schedule_id uuid references public.schedules(id) on delete set null;
alter table public.attendance add column if not exists session_id uuid references public.attendance_sessions(id) on delete set null;

create index if not exists idx_att_person_time on public.attendance(person_id, scanned_at desc);
create index if not exists idx_att_time on public.attendance(scanned_at desc);
create index if not exists idx_att_session on public.attendance(session_id);
create index if not exists idx_att_subject on public.attendance(subject_id);

-- ------------------------------------------------------------
-- 1b) TAP → SESSION SAFETY NET
-- An older deployed device endpoint only writes plain attendance
-- rows (no session). This trigger links every tap to the correct
-- class session and opens/reopens the session for teacher taps,
-- so the Attendance page works even before the endpoint is
-- redeployed. Newer endpoints set session_id themselves and are
-- left untouched. Any error inside the trigger is ignored so a
-- tap is never lost.
-- ------------------------------------------------------------
create or replace function public.link_attendance_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_local    timestamp := (now() at time zone 'Asia/Manila');
  v_date     date      := v_local::date;
  v_dow      integer   := extract(dow from v_local)::integer;
  v_minutes  integer   := extract(hour from v_local)::integer * 60
                         + extract(minute from v_local)::integer;
  v_kind     text;
  v_sched    public.schedules%rowtype;
  v_session  public.attendance_sessions%rowtype;
  v_last     text;
  v_last_at  timestamptz;
  v_step     text      := '';
  v_mode     text      := 'in';
begin
  -- The endpoint already handled this tap.
  if new.session_id is not null then
    return new;
  end if;

  select person_type into v_kind from public.people where id = new.person_id;
  if v_kind is null then
    return new;
  end if;

  if v_kind in ('teacher', 'dean') then
    select s.* into v_sched
      from public.schedules s
     where s.active
       and s.day_of_week = v_dow
       and v_minutes between (extract(hour from s.time_in)::integer * 60
                              + extract(minute from s.time_in)::integer) - 15
                          and (extract(hour from s.time_out)::integer * 60
                              + extract(minute from s.time_out)::integer)
       and (
         s.teacher_id = new.person_id
         or exists (
           select 1 from public.subject_enrollments e
            where e.subject_id = s.subject_id
              and e.person_id  = new.person_id
              and e.role       = 'teacher'
         )
       )
     order by abs(v_minutes - (extract(hour from s.time_in)::integer * 60
                               + extract(minute from s.time_in)::integer))
     limit 1;

    if v_sched.id is null then
      return new;
    end if;

    select * into v_session
      from public.attendance_sessions
     where schedule_id = v_sched.id
       and session_date = v_date;

    -- Teacher taps step through the class:
    --   1. open (time-in)   2. switch to time-out   3. save & close
    if v_session.id is null then
      insert into public.attendance_sessions
        (schedule_id, session_date, opened_by, opened_at, status, mode, mode_changed_at, mode_changed_by)
      values (v_sched.id, v_date, new.person_id, now(), 'open', 'in', now(), new.person_id)
      on conflict (schedule_id, session_date) do nothing;

      select * into v_session
        from public.attendance_sessions
       where schedule_id = v_sched.id
         and session_date = v_date;

      v_step := 'opened';
    elsif v_session.status = 'closed' then
      update public.attendance_sessions
         set status = 'open',
             opened_by = new.person_id,
             opened_at = now(),
             closed_at = null,
             closed_by = null,
             mode = 'in',
             mode_changed_at = now(),
             mode_changed_by = new.person_id
       where id = v_session.id
       returning * into v_session;

      v_step := 'reopened';
    elsif v_session.mode = 'in' then
      update public.attendance_sessions
         set mode = 'out',
             mode_changed_at = now(),
             mode_changed_by = new.person_id
       where id = v_session.id
       returning * into v_session;

      v_step := 'time_out';
    else
      update public.attendance_sessions
         set status = 'closed',
             closed_at = now(),
             closed_by = new.person_id
       where id = v_session.id
       returning * into v_session;

      v_step := 'saved';
    end if;

    new.session_id  := v_session.id;
    new.schedule_id := v_sched.id;
    new.subject_id  := v_sched.subject_id;

    if v_step in ('opened', 'reopened') then
      -- Reopening should not count the teacher twice: only the first scan
      -- for this session is a real time-in.
      if v_step = 'reopened' then
        select a.record_type into v_last
          from public.attendance a
         where a.session_id = v_session.id
           and a.person_id  = new.person_id
         order by a.scanned_at desc
         limit 1;

        if v_last is not null then
          new.status      := 'duplicate';
          new.record_type := v_last;
          return new;
        end if;
      end if;

      new.record_type := 'in';
      return new;
    end if;

    -- Mode change / save: keep the tap in the log but do not count it.
    select a.record_type into v_last
      from public.attendance a
     where a.session_id = v_session.id
       and a.person_id  = new.person_id
     order by a.scanned_at desc
     limit 1;

    new.status      := 'duplicate';
    new.record_type := coalesce(v_last, 'in');
    return new;
  end if;

  -- Student (or any other enrolled person): attach to the open session
  -- for the class that is running right now.
  select ses.* into v_session
    from public.attendance_sessions ses
    join public.schedules s on s.id = ses.schedule_id
   where ses.session_date = v_date
     and ses.status = 'open'
     and s.day_of_week = v_dow
     and v_minutes between (extract(hour from s.time_in)::integer * 60
                            + extract(minute from s.time_in)::integer) - 15
                        and (extract(hour from s.time_out)::integer * 60
                            + extract(minute from s.time_out)::integer)
     and exists (
       select 1 from public.subject_enrollments e
        where e.subject_id = s.subject_id
          and e.person_id  = new.person_id
          and e.role       = 'student'
     )
   order by ses.opened_at desc
   limit 1;

  if v_session.id is null then
    return new;
  end if;

  select s.* into v_sched from public.schedules s where s.id = v_session.schedule_id;

  select a.record_type, a.scanned_at
    into v_last, v_last_at
    from public.attendance a
   where a.session_id = v_session.id
     and a.person_id  = new.person_id
   order by a.scanned_at desc
   limit 1;

  new.session_id  := v_session.id;
  new.schedule_id := v_sched.id;
  new.subject_id  := v_sched.subject_id;

  v_mode := coalesce(v_session.mode, 'in');

  if v_last_at is not null
     and v_last_at > coalesce(new.scanned_at, now()) - interval '60 seconds' then
    -- Same student tapped twice within a minute.
    new.status      := 'duplicate';
    new.record_type := v_last;
  elsif v_mode = 'in' then
    if v_last = 'in' then
      new.status      := 'duplicate';
      new.record_type := 'in';
    else
      new.record_type := 'in';
    end if;
  else
    -- Time-out can only follow a time-in from this session.
    if v_last is null or v_last = 'out' then
      new.status      := 'duplicate';
      new.record_type := 'out';
    else
      new.record_type := 'out';
    end if;
  end if;

  return new;
exception
  when others then
    raise warning 'link_attendance_session skipped tap %: %', new.id, sqlerrm;
    return new;
end;
$$;

-- Trigger functions cannot be called directly over the API, so no grant is needed.
drop trigger if exists trg_link_attendance_session on public.attendance;
create trigger trg_link_attendance_session
  before insert on public.attendance
  for each row execute function public.link_attendance_session();

-- single-row system state (armed capture window)
create table if not exists public.system_state (
  id int primary key default 1 check (id = 1),
  registration_armed boolean not null default false,
  registration_expires_at timestamptz,
  registration_uid text,
  updated_at timestamptz not null default now()
);
insert into public.system_state (id) values (1) on conflict (id) do nothing;

-- ------------------------------------------------------------
-- 2) FUNCTIONS & TRIGGERS
-- ------------------------------------------------------------

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

drop trigger if exists trg_profiles_updated on public.profiles;
create trigger trg_profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_system_state_updated on public.system_state;
create trigger trg_system_state_updated before update on public.system_state
  for each row execute function public.set_updated_at();

-- auto-create profile when a user signs up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id, new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email,'@',1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and active is not false
  );
$$;

-- ---------- role / scope helpers (used by RLS and RPCs) ----------

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles
  where id = auth.uid() and active is not false;
$$;

create or replace function public.app_person_id() returns uuid
language sql stable security definer set search_path = public as $$
  select person_id from public.profiles
  where id = auth.uid() and active is not false;
$$;

create or replace function public.app_department() returns text
language sql stable security definer set search_path = public as $$
  select department from public.profiles
  where id = auth.uid() and active is not false;
$$;

create or replace function public.is_dean() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'dean' and active is not false
  );
$$;

create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('teacher','user') and active is not false
  );
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('admin','dean','teacher','user')
      and active is not false
  );
$$;

-- A dean with no department monitors the whole school.
create or replace function public.dean_is_school_wide() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'dean'
      and active is not false
      and nullif(btrim(coalesce(department, '')), '') is null
  );
$$;

-- Department coverage: admins cover everything; deans cover their own
-- department, or every department when their department is blank.
create or replace function public.dean_covers_department(p_department text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or (
      public.is_dean()
      and (
        public.dean_is_school_wide()
        or (
          nullif(btrim(coalesce(p_department, '')), '') is not null
          and btrim(p_department) = (
            select btrim(coalesce(department, ''))
            from public.profiles
            where id = auth.uid()
          )
        )
      )
    );
$$;

-- Does the signed-in teacher own this subject (as enrolled teacher or via a schedule)?
create or replace function public.teaches_subject(p_subject_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.subject_enrollments e
    where e.subject_id = p_subject_id
      and e.person_id = public.app_person_id()
      and e.role = 'teacher'
  ) or exists (
    select 1 from public.schedules s
    where s.subject_id = p_subject_id
      and s.teacher_id = public.app_person_id()
  );
$$;

create or replace function public.can_access_subject(p_subject_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or (
      public.is_dean()
      and public.dean_covers_department(
        (select department from public.subjects where id = p_subject_id)
      )
    )
    or (
      public.is_teacher()
      and public.teaches_subject(p_subject_id)
    );
$$;

-- A dean (or admin) may create and edit schedules for this subject.
create or replace function public.can_manage_subject(p_subject_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or (
      public.is_dean()
      and public.dean_covers_department(
        (select department from public.subjects where id = p_subject_id)
      )
    );
$$;

create or replace function public.can_access_schedule(p_schedule_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.schedules s
    join public.subjects sub on sub.id = s.subject_id
    where s.id = p_schedule_id
      and (
        public.is_admin()
        or (
          public.is_dean()
          and public.dean_covers_department(sub.department)
        )
        or (
          public.is_teacher()
          and (
            s.teacher_id = public.app_person_id()
            or exists (
              select 1 from public.subject_enrollments e
              where e.subject_id = s.subject_id
                and e.person_id = public.app_person_id()
                and e.role = 'teacher'
            )
          )
        )
      )
  );
$$;

create or replace function public.can_view_person(p_person_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or p_person_id = public.app_person_id()
    or (
      public.is_dean()
      and (
        public.dean_is_school_wide()
        or public.dean_covers_department(
          (select department from public.people where id = p_person_id)
        )
        or exists (
          select 1
          from public.subject_enrollments e
          join public.subjects s on s.id = e.subject_id
          where e.person_id = p_person_id
            and public.dean_covers_department(s.department)
        )
        or exists (
          select 1
          from public.schedules sch
          join public.subjects s on s.id = sch.subject_id
          where sch.teacher_id = p_person_id
            and public.dean_covers_department(s.department)
        )
      )
    )
    or (
      public.is_teacher()
      and exists (
        select 1
        from public.subject_enrollments e
        where e.person_id = p_person_id
          and e.subject_id in (
            select e2.subject_id
            from public.subject_enrollments e2
            where e2.person_id = public.app_person_id()
              and e2.role = 'teacher'
          )
      )
    );
$$;

-- Non-admins may only change their own display name. Role, status,
-- department, email and staff link are administrator-controlled.
-- This trigger is intentionally SECURITY INVOKER so current_user reflects
-- the PostgREST role; is_admin() is security definer and bypasses RLS.
create or replace function public.guard_profile_update() returns trigger
language plpgsql set search_path = public as $$
begin
  -- SQL editor / service role migrations and the seed script run as a
  -- privileged database role and must not be blocked.
  if current_user in ('postgres','service_role','supabase_admin','supabase_auth_admin') then
    return new;
  end if;

  if public.is_admin() then
    return new;
  end if;

  if new.role        is distinct from old.role
     or new.active      is distinct from old.active
     or new.person_id   is distinct from old.person_id
     or new.department  is distinct from old.department
     or new.email       is distinct from old.email then
    raise exception 'only administrators can change role, department, staff link, email or account status';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_profiles_guard on public.profiles;
create trigger trg_profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();

-- atomically replace the teacher + student roster of a subject
create or replace function public.enroll_subject(
  p_subject_id uuid,
  p_teacher_id uuid,
  p_student_ids uuid[] default '{}'
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;

  if not exists (select 1 from public.subjects where id = p_subject_id) then
    raise exception 'subject not found';
  end if;

  if p_teacher_id is not null and not exists (
    select 1 from public.people
    where id = p_teacher_id and person_type in ('teacher','dean') and active
  ) then
    raise exception 'selected teacher is invalid';
  end if;

  if exists (
    select 1
    from unnest(coalesce(p_student_ids, '{}'::uuid[])) as t(pid)
    where t.pid is not null
      and t.pid <> coalesce(p_teacher_id, '00000000-0000-0000-0000-000000000000'::uuid)
      and not exists (
        select 1 from public.people p
        where p.id = t.pid and p.person_type = 'student' and p.active
      )
  ) then
    raise exception 'one or more selected students are invalid';
  end if;

  delete from public.subject_enrollments where subject_id = p_subject_id;

  if p_teacher_id is not null then
    insert into public.subject_enrollments (subject_id, person_id, role)
    values (p_subject_id, p_teacher_id, 'teacher');

    -- Keep existing schedules consistent with the newly enrolled teacher.
    update public.schedules
       set teacher_id = p_teacher_id
     where subject_id = p_subject_id;
  end if;

  insert into public.subject_enrollments (subject_id, person_id, role)
  select p_subject_id, t.pid, 'student'
  from unnest(coalesce(p_student_ids, '{}'::uuid[])) as t(pid)
  where t.pid is not null
    and t.pid <> coalesce(p_teacher_id, '00000000-0000-0000-0000-000000000000'::uuid)
  on conflict (subject_id, person_id) do nothing;
end;
$$;

revoke execute on function public.enroll_subject(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.enroll_subject(uuid, uuid, uuid[]) to authenticated;

-- auto-close sessions whose schedule window already ended (role-scoped)
create or replace function public.close_stale_sessions(
  p_date date default current_date,
  p_time time default current_time
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if not public.is_staff() then
    raise exception 'not authorized';
  end if;

  update public.attendance_sessions s
     set status = 'closed', closed_at = now()
    from public.schedules sch
    join public.subjects sub on sub.id = sch.subject_id
   where s.schedule_id = sch.id
     and s.status = 'open'
     and (
       s.session_date < p_date
       or (
         s.session_date = p_date
         and sch.time_out < p_time
         -- A staff member who explicitly opened/reopened the class after
         -- its scheduled end keeps control of it until they save it.
         and coalesce(s.mode_changed_at, s.opened_at) < (
           (s.session_date::timestamp + sch.time_out) at time zone 'Asia/Manila'
         )
       )
     )
     and (
       public.is_admin()
       or (
         public.is_dean()
         and public.dean_covers_department(sub.department)
       )
       or (
         public.is_teacher()
         and (
           sch.teacher_id = public.app_person_id()
           or exists (
             select 1 from public.subject_enrollments e
             where e.subject_id = sch.subject_id
               and e.person_id = public.app_person_id()
               and e.role = 'teacher'
           )
         )
       )
     );

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.close_stale_sessions(date, time) from public, anon;
grant execute on function public.close_stale_sessions(date, time) to authenticated;

-- Manual class-session control for admin, dean and the owning teacher.
-- Actions: open (open/reopen in time-in mode), in (switch back to time-in),
-- out (switch to time-out), save (close), reopen (same as open).
create or replace function public.staff_session_action(
  p_schedule_id uuid,
  p_action text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_local   timestamp := (now() at time zone 'Asia/Manila');
  v_date    date      := v_local::date;
  v_person  uuid      := public.app_person_id();
  v_session public.attendance_sessions%rowtype;
  v_action  text      := lower(btrim(coalesce(p_action, '')));
begin
  if not public.is_staff() then
    raise exception 'not authorized';
  end if;

  if v_action not in ('open','in','out','save','reopen') then
    raise exception 'unknown session action: %', p_action;
  end if;

  if not public.can_access_schedule(p_schedule_id) then
    raise exception 'not authorized for this class';
  end if;

  select * into v_session
    from public.attendance_sessions
   where schedule_id = p_schedule_id
     and session_date = v_date;

  if v_action = 'open' then
    if v_session.id is null then
      insert into public.attendance_sessions
        (schedule_id, session_date, opened_by, opened_at, status, mode, mode_changed_at, mode_changed_by)
      values
        (p_schedule_id, v_date, v_person, now(), 'open', 'in', now(), v_person)
      on conflict (schedule_id, session_date) do nothing
      returning * into v_session;
    else
      update public.attendance_sessions
         set status = 'open',
             opened_by = coalesce(v_person, opened_by),
             opened_at = now(),
             closed_at = null,
             closed_by = null,
             mode = 'in',
             mode_changed_at = now(),
             mode_changed_by = v_person
       where id = v_session.id
       returning * into v_session;
    end if;
  elsif v_action in ('in','out') then
    if v_session.id is null then
      raise exception 'open the class before switching attendance mode';
    end if;
    update public.attendance_sessions
       set status = 'open',
           mode = v_action,
           mode_changed_at = now(),
           mode_changed_by = v_person
     where id = v_session.id
     returning * into v_session;
  elsif v_action = 'save' then
    if v_session.id is null then
      raise exception 'there is no session to save';
    end if;
    update public.attendance_sessions
       set status = 'closed',
           closed_at = now(),
           closed_by = v_person
     where id = v_session.id
     returning * into v_session;
  else -- reopen
    if v_session.id is null then
      raise exception 'there is no session to reopen';
    end if;
    update public.attendance_sessions
       set status = 'open',
           mode = 'in',
           closed_at = null,
           closed_by = null,
           mode_changed_at = now(),
           mode_changed_by = v_person
     where id = v_session.id
     returning * into v_session;
  end if;

  select * into v_session
    from public.attendance_sessions
   where schedule_id = p_schedule_id
     and session_date = v_date;

  return v_session.id;
end;
$$;

revoke execute on function public.staff_session_action(uuid, text) from public, anon;
grant execute on function public.staff_session_action(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- 2b) ACCOUNT MANAGEMENT RPCS
-- The browser only has the publishable key, so creating auth users
-- must happen through security-definer functions.
-- ------------------------------------------------------------

create or replace function public.admin_create_account(
  p_email text,
  p_password text,
  p_full_name text,
  p_role text,
  p_department text default null,
  p_person_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_email      text := lower(btrim(coalesce(p_email, '')));
  v_role       text := lower(btrim(coalesce(p_role, 'teacher')));
  v_name       text := btrim(coalesce(p_full_name, ''));
  v_department text := nullif(btrim(coalesce(p_department, '')), '');
  v_uid        uuid := gen_random_uuid();
  v_person     uuid := p_person_id;
  v_existing   uuid;
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;
  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'a valid email address is required';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'the password must be at least 8 characters long';
  end if;
  if v_role not in ('admin', 'dean', 'teacher') then
    raise exception 'invalid account role';
  end if;
  if v_name = '' then
    raise exception 'full name is required';
  end if;

  select id into v_existing from auth.users where lower(email) = v_email;
  if v_existing is not null then
    raise exception 'an account with that email already exists';
  end if;

  if v_role = 'admin' then
    v_department := null;
    v_person := null;
  else
    if v_person is not null then
      if not exists (
        select 1 from public.people
        where id = v_person and person_type in ('teacher', 'dean')
      ) then
        raise exception 'the selected staff record is not a teacher or dean';
      end if;
      if exists (select 1 from public.profiles where person_id = v_person) then
        raise exception 'that staff record is already linked to another account';
      end if;

      update public.people
         set full_name = v_name,
             department = coalesce(v_department, department),
             person_type = case when v_role = 'dean' then 'dean' else person_type end
       where id = v_person;
    else
      insert into public.people (full_name, person_type, department, active)
      values (
        v_name,
        case when v_role = 'dean' then 'dean' else 'teacher' end,
        v_department,
        true
      )
      returning id into v_person;
    end if;
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token,
    email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_uid,
    'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', v_name),
    '', '', '', ''
  );

  insert into auth.identities (
    id, provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), v_uid::text, v_uid,
    jsonb_build_object(
      'sub', v_uid::text, 'email', v_email, 'email_verified', true
    ),
    'email', now(), now(), now()
  );

  insert into public.profiles (id, email, full_name, role, department, person_id, active)
  values (v_uid, v_email, v_name, v_role, v_department, v_person, true)
  on conflict (id) do update
    set email = excluded.email,
        full_name = excluded.full_name,
        role = excluded.role,
        department = excluded.department,
        person_id = excluded.person_id,
        active = true;

  return v_uid;
end;
$$;

revoke execute on function public.admin_create_account(text, text, text, text, text, uuid) from public, anon;
grant execute on function public.admin_create_account(text, text, text, text, text, uuid) to authenticated;

create or replace function public.admin_update_account(
  p_profile_id uuid,
  p_full_name text,
  p_role text,
  p_department text default null,
  p_person_id uuid default null,
  p_active boolean default true
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_role       text := lower(btrim(coalesce(p_role, 'teacher')));
  v_name       text := btrim(coalesce(p_full_name, ''));
  v_department text := nullif(btrim(coalesce(p_department, '')), '');
  v_active     boolean := coalesce(p_active, true);
  v_person     uuid := p_person_id;
  v_old        public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;

  select * into v_old from public.profiles where id = p_profile_id;
  if v_old.id is null then
    raise exception 'account not found';
  end if;

  if v_role not in ('admin', 'dean', 'teacher', 'user') then
    raise exception 'invalid account role';
  end if;
  if v_name = '' then
    raise exception 'full name is required';
  end if;

  -- Never allow the school to lose its last active administrator.
  if v_old.role = 'admin' and (v_role <> 'admin' or not v_active) then
    if (select count(*) from public.profiles where role = 'admin' and active is not false) <= 1 then
      raise exception 'the school must keep at least one active administrator';
    end if;
  end if;

  if v_role in ('admin', 'user') then
    v_department := null;
    v_person := null;
  else
    -- Leaving the staff link blank creates a matching people record, so
    -- the account is never left unable to see its classes. Only do this
    -- when the role actually changes (e.g. promoting an unlinked account),
    -- never as a side effect of enabling or disabling it.
    if v_person is null and v_old.person_id is null and v_role <> v_old.role then
      insert into public.people (full_name, person_type, department, active)
      values (
        v_name,
        case when v_role = 'dean' then 'dean' else 'teacher' end,
        v_department,
        true
      )
      returning id into v_person;
    end if;

    if v_person is not null then
      if v_person <> coalesce(v_old.person_id, '00000000-0000-0000-0000-000000000000'::uuid) then
        if not exists (
          select 1 from public.people
          where id = v_person and person_type in ('teacher', 'dean')
        ) then
          raise exception 'the selected staff record is not a teacher or dean';
        end if;
        if exists (
          select 1 from public.profiles
          where person_id = v_person and id <> p_profile_id
        ) then
          raise exception 'that staff record is already linked to another account';
        end if;
      end if;

      update public.people
         set full_name = v_name,
             department = coalesce(v_department, department),
             person_type = case when v_role = 'dean' then 'dean' else person_type end
       where id = v_person;
    end if;
  end if;

  update public.profiles
     set full_name = v_name,
         role = v_role,
         department = v_department,
         person_id = v_person,
         active = v_active
   where id = p_profile_id;
end;
$$;

revoke execute on function public.admin_update_account(uuid, text, text, text, uuid, boolean) from public, anon;
grant execute on function public.admin_update_account(uuid, text, text, text, uuid, boolean) to authenticated;

create or replace function public.admin_set_account_password(
  p_profile_id uuid,
  p_password text
) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'the password must be at least 8 characters long';
  end if;
  if not exists (select 1 from auth.users where id = p_profile_id) then
    raise exception 'account not found';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_profile_id;
end;
$$;

revoke execute on function public.admin_set_account_password(uuid, text) from public, anon;
grant execute on function public.admin_set_account_password(uuid, text) to authenticated;

create or replace function public.admin_delete_account(p_profile_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_old public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;
  if p_profile_id = auth.uid() then
    raise exception 'you cannot delete your own account';
  end if;

  select * into v_old from public.profiles where id = p_profile_id;
  if v_old.id is null then
    raise exception 'account not found';
  end if;

  if v_old.role = 'admin'
     and (select count(*) from public.profiles where role = 'admin' and active is not false) <= 1 then
    raise exception 'the school must keep at least one active administrator';
  end if;

  -- Deleting the auth user cascades to the profile row. People and
  -- attendance history are intentionally preserved.
  delete from auth.users where id = p_profile_id;
end;
$$;

revoke execute on function public.admin_delete_account(uuid) from public, anon;
grant execute on function public.admin_delete_account(uuid) to authenticated;

-- ------------------------------------------------------------
-- 3) RLS
-- ------------------------------------------------------------

alter table public.profiles             enable row level security;
alter table public.people               enable row level security;
alter table public.rfid_cards           enable row level security;
alter table public.subjects             enable row level security;
alter table public.subject_enrollments  enable row level security;
alter table public.schedules            enable row level security;
alter table public.attendance_sessions  enable row level security;
alter table public.attendance           enable row level security;
alter table public.system_state         enable row level security;
alter table public.devices              enable row level security;

-- profiles: self read/write (name only), admin sees all, deans see staff in scope
drop policy if exists p_profiles_read on public.profiles;
create policy p_profiles_read on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or public.is_admin()
    or (
      public.is_dean()
      and (
        public.dean_is_school_wide()
        or department = public.app_department()
        or (person_id is not null and public.can_view_person(person_id))
      )
    )
  );

drop policy if exists p_profiles_update_self on public.profiles;
create policy p_profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- people: scoped read; admin writes
drop policy if exists p_people_admin on public.people;
drop policy if exists p_people_read on public.people;
create policy p_people_read on public.people for select to authenticated
  using (public.can_view_person(id));

drop policy if exists p_people_admin_insert on public.people;
create policy p_people_admin_insert on public.people for insert to authenticated
  with check (public.is_admin());

drop policy if exists p_people_admin_update on public.people;
create policy p_people_admin_update on public.people for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_people_admin_delete on public.people;
create policy p_people_admin_delete on public.people for delete to authenticated
  using (public.is_admin());

-- rfid_cards: scoped read; admin writes
drop policy if exists p_rfid_admin on public.rfid_cards;
drop policy if exists p_rfid_read on public.rfid_cards;
create policy p_rfid_read on public.rfid_cards for select to authenticated
  using (public.can_view_person(person_id));

drop policy if exists p_rfid_admin_insert on public.rfid_cards;
create policy p_rfid_admin_insert on public.rfid_cards for insert to authenticated
  with check (public.is_admin());

drop policy if exists p_rfid_admin_update on public.rfid_cards;
create policy p_rfid_admin_update on public.rfid_cards for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_rfid_admin_delete on public.rfid_cards;
create policy p_rfid_admin_delete on public.rfid_cards for delete to authenticated
  using (public.is_admin());

-- subjects: scoped read; admin writes
drop policy if exists p_subjects_admin on public.subjects;
drop policy if exists p_subjects_read on public.subjects;
create policy p_subjects_read on public.subjects for select to authenticated
  using (public.can_access_subject(id));

drop policy if exists p_subjects_admin_insert on public.subjects;
create policy p_subjects_admin_insert on public.subjects for insert to authenticated
  with check (public.is_admin());

drop policy if exists p_subjects_admin_update on public.subjects;
create policy p_subjects_admin_update on public.subjects for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_subjects_admin_delete on public.subjects;
create policy p_subjects_admin_delete on public.subjects for delete to authenticated
  using (public.is_admin());

-- subject_enrollments: scoped read; admin writes (enroll_subject RPC bypasses RLS safely)
drop policy if exists p_enroll_admin on public.subject_enrollments;
drop policy if exists p_enroll_read on public.subject_enrollments;
create policy p_enroll_read on public.subject_enrollments for select to authenticated
  using (
    public.can_access_subject(subject_id)
    or public.can_view_person(person_id)
  );

drop policy if exists p_enroll_admin_insert on public.subject_enrollments;
create policy p_enroll_admin_insert on public.subject_enrollments for insert to authenticated
  with check (public.is_admin());

drop policy if exists p_enroll_admin_update on public.subject_enrollments;
create policy p_enroll_admin_update on public.subject_enrollments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_enroll_admin_delete on public.subject_enrollments;
create policy p_enroll_admin_delete on public.subject_enrollments for delete to authenticated
  using (public.is_admin());

-- schedules: scoped read; admin + dean (department) can create/edit; teachers read-only
drop policy if exists p_sched_admin on public.schedules;
drop policy if exists p_sched_read on public.schedules;
create policy p_sched_read on public.schedules for select to authenticated
  using (public.can_access_schedule(id));

drop policy if exists p_sched_staff_insert on public.schedules;
create policy p_sched_staff_insert on public.schedules for insert to authenticated
  with check (public.can_manage_subject(subject_id));

drop policy if exists p_sched_staff_update on public.schedules;
create policy p_sched_staff_update on public.schedules for update to authenticated
  using (public.can_manage_subject(subject_id))
  with check (public.can_manage_subject(subject_id));

drop policy if exists p_sched_staff_delete on public.schedules;
create policy p_sched_staff_delete on public.schedules for delete to authenticated
  using (public.can_manage_subject(subject_id));

-- attendance_sessions: admin, dean (department) and owning teacher
drop policy if exists p_sessions_admin_read on public.attendance_sessions;
drop policy if exists p_sessions_read on public.attendance_sessions;
create policy p_sessions_read on public.attendance_sessions for select to authenticated
  using (public.can_access_schedule(schedule_id));

drop policy if exists p_sessions_admin_update on public.attendance_sessions;
drop policy if exists p_sessions_staff_update on public.attendance_sessions;
create policy p_sessions_staff_update on public.attendance_sessions for update to authenticated
  using (public.can_access_schedule(schedule_id))
  with check (public.can_access_schedule(schedule_id));

-- attendance: scoped read only (edge function writes with service_role)
drop policy if exists p_att_admin_read on public.attendance;
drop policy if exists p_att_read on public.attendance;
create policy p_att_read on public.attendance for select to authenticated
  using (
    public.is_admin()
    or (schedule_id is not null and public.can_access_schedule(schedule_id))
    or (schedule_id is null and person_id = public.app_person_id())
  );

-- system_state: admins read + update (the "arm" button)
drop policy if exists p_state_admin_read on public.system_state;
create policy p_state_admin_read on public.system_state for select to authenticated
  using (public.is_admin());

drop policy if exists p_state_admin_update on public.system_state;
create policy p_state_admin_update on public.system_state for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- devices: admins read
drop policy if exists p_devices_admin_read on public.devices;
create policy p_devices_admin_read on public.devices for select to authenticated
  using (public.is_admin());

-- explicit grants (RLS still applies)
grant select                         on public.profiles            to authenticated;
-- Users may edit their own display name; the guard trigger blocks every
-- other column (role, status, department, staff link, email).
grant update (full_name)             on public.profiles            to authenticated;
grant select                         on public.people              to authenticated;
grant select                         on public.rfid_cards          to authenticated;
grant select                         on public.subjects            to authenticated;
grant select                         on public.subject_enrollments to authenticated;
grant select                         on public.schedules           to authenticated;
grant select, update                 on public.attendance_sessions to authenticated;
grant select                         on public.attendance          to authenticated;
grant select, insert, update, delete on public.people              to authenticated;
grant select, insert, update, delete on public.rfid_cards          to authenticated;
grant select, insert, update, delete on public.subjects            to authenticated;
grant select, insert, update, delete on public.subject_enrollments to authenticated;
grant select, insert, update, delete on public.schedules           to authenticated;
grant select, update                 on public.system_state        to authenticated;
grant select                         on public.devices             to authenticated;

-- ------------------------------------------------------------
-- 4) SEED — admin user + one test device
-- ------------------------------------------------------------

do $$
declare
  v_email text := 'hernalwinston@gmail.com';
  v_pass  text := 'admin123';
  v_name  text := 'Hernal Winston';
  v_uid   uuid;
begin
  select id into v_uid from auth.users where email = v_email;

  if v_uid is null then
    v_uid := gen_random_uuid();

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data,
      confirmation_token, recovery_token,
      email_change_token_new, email_change
    ) values (
      '00000000-0000-0000-0000-000000000000', v_uid,
      'authenticated','authenticated', v_email,
      extensions.crypt(v_pass, extensions.gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', v_name),
      '', '', '', ''
    );

    insert into auth.identities (
      id, provider_id, user_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_uid::text, v_uid,
      jsonb_build_object(
        'sub', v_uid::text, 'email', v_email, 'email_verified', true
      ),
      'email', now(), now(), now()
    );
  else
    update auth.users
       set encrypted_password = extensions.crypt(v_pass, extensions.gen_salt('bf')),
           email_confirmed_at = coalesce(email_confirmed_at, now()),
           updated_at = now()
     where id = v_uid;
  end if;

  insert into public.profiles (id, email, full_name, role, active)
  values (v_uid, v_email, v_name, 'admin', true)
  on conflict (id) do update
    set role = 'admin', email = excluded.email, full_name = excluded.full_name, active = true;
end;
$$;

-- test device — CHANGE this secret before shipping to anyone
-- Default:  test-device-secret-CHANGE-ME
insert into public.devices (name, secret_hash)
values (
  'ESP32-S3 Terminal (test)',
  encode(extensions.digest('test-device-secret-CHANGE-ME', 'sha256'), 'hex')
)
on conflict (secret_hash) do nothing;

-- ------------------------------------------------------------
-- 5) VERIFY
-- ------------------------------------------------------------
select 'profiles'           as t, count(*) from public.profiles    union all
select 'people',              count(*) from public.people          union all
select 'rfid_cards',          count(*) from public.rfid_cards      union all
select 'subjects',            count(*) from public.subjects        union all
select 'subject_enrollments', count(*) from public.subject_enrollments union all
select 'schedules',           count(*) from public.schedules       union all
select 'attendance_sessions', count(*) from public.attendance_sessions union all
select 'attendance',          count(*) from public.attendance      union all
select 'devices',             count(*) from public.devices         union all
select 'system_state',        count(*) from public.system_state;
