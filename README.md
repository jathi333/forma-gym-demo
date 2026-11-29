# Forma Gym cloud upgrade

This upgrade keeps the Transformation Club design but makes Supabase the source
of truth for member data, authentication, authorization, reports, and
cross-device updates. Browser storage is now used only for a temporary offline
mutation queue and for a one-time legacy import.

## Included

- Individual member email/password logins, logout, password recovery, and
  administrator account activation/deactivation.
- Row-level security: members can access only their own records; staff have
  staff access; only administrators manage member accounts.
- Cloud records for members, daily health sessions, workouts and muscle-group
  associations, diet, water, attendance, schedules, legacy progress records,
  and trainer comments.
- Morning, afternoon, and evening health reports; multi-select muscle groups;
  diet and water tracking; joining-date-aware weekly reports; printable monthly
  reports with trainer comments; realtime updates; offline queue/retry; and
  optimistic conflict detection.

The member-facing interface deliberately has no joining date or Progress
section. The internal joining date, measurements, and progress photos are
retained for reporting and migration.

## Supabase setup

1. Create a Supabase project. In Authentication settings, set the Site URL to
   the production Vercel URL and add it to Redirect URLs. Disable public
   sign-ups; member accounts are created only by an administrator.
2. On a trusted machine with the Supabase CLI, link and deploy:

       supabase link --project-ref YOUR_PROJECT_REF
       supabase db push
       supabase functions deploy manage-member

3. Create the first owner account in Supabase Authentication. The auth.users
   trigger creates a matching profile. In the Supabase SQL editor, run:

       update public.members
       set role = 'admin', is_active = true
       where lower(email) = lower('owner@example.com');

   Replace the email address with the actual owner account. This one-time
   server-side action is intentional: no browser user can promote itself.
4. In Vercel, set SUPABASE_URL and SUPABASE_ANON_KEY for Production and
   Preview, then redeploy. The anon key is designed for browser use; the RLS
   policies protect the data. Never put SUPABASE_SERVICE_ROLE_KEY in Vercel or
   browser code. The deployed Supabase Edge Function receives it internally.
5. For local static development, copy config.example.js to untracked config.js
   and set the same two public values.

## Legacy migration and verification

Before replacing the browser-only deployment, download a JSON backup from its
Backup & settings screen. Sign in as the administrator, open Legacy import,
and upload that backup (or import directly in the old browser). The importer
preserves the original member object in legacy_metadata and maps workouts,
attendance, measurements, photos, and comments into cloud records. It never
clears old browser data. Create a login for each imported member from that
member's profile.

Run the available static checks:

    node --test tests/*.test.js
    node --check app.js
    node --check api/config.js

After deployment, use a phone and laptop to verify same-account health,
workout, diet, and water synchronization; offline queuing; RLS isolation;
joining-date-aware reports; trainer comments in Print/PDF; and responsive
member screens. A live Supabase project and deployment credentials are not in
this repository, so live RLS, Realtime, authentication, Edge Function, and
two-device tests must be run after the setup above.
