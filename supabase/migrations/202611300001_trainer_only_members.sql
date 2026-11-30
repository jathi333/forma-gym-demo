-- Trainer-only access: clients remain records, not portal users.
-- Active administrator accounts can manage all member records.

drop policy if exists "authenticated read branches" on public.branches;
drop policy if exists "staff manage branches" on public.branches;
create policy "staff read branches" on public.branches for select to authenticated
  using (public.is_admin());
create policy "admin manage branches" on public.branches for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "members read permitted profiles" on public.members;
drop policy if exists "admins manage profiles" on public.members;
create policy "staff read member profiles" on public.members for select to authenticated
  using (public.is_admin());
create policy "staff create client profiles" on public.members for insert to authenticated
  with check (public.is_admin() and role = 'member' and auth_user_id is null);
create policy "staff update client profiles" on public.members for update to authenticated
  using (public.is_admin() and role = 'member')
  with check (public.is_admin() and role = 'member');

drop policy if exists "read own or staff health" on public.health_reports;
drop policy if exists "write own or staff health" on public.health_reports;
create policy "staff manage health" on public.health_reports for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff workouts" on public.workout_records;
drop policy if exists "write own or staff workouts" on public.workout_records;
create policy "staff manage workouts" on public.workout_records for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff workout groups" on public.workout_muscle_groups;
create policy "staff read workout groups" on public.workout_muscle_groups for select to authenticated
  using (public.is_admin());

drop policy if exists "read own or staff diet" on public.diet_entries;
drop policy if exists "write own or staff diet" on public.diet_entries;
create policy "staff manage diet" on public.diet_entries for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff water" on public.water_intake;
drop policy if exists "write own or staff water" on public.water_intake;
create policy "staff manage water" on public.water_intake for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff attendance" on public.member_attendance;
drop policy if exists "write own or staff attendance" on public.member_attendance;
create policy "staff manage attendance" on public.member_attendance for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff schedules" on public.member_schedules;
drop policy if exists "write own or staff schedules" on public.member_schedules;
create policy "staff manage schedules" on public.member_schedules for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff measurements" on public.body_measurements;
drop policy if exists "write own or staff measurements" on public.body_measurements;
create policy "staff manage measurements" on public.body_measurements for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff progress photos" on public.progress_photos;
drop policy if exists "write own or staff progress photos" on public.progress_photos;
create policy "staff manage progress photos" on public.progress_photos for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own or staff monthly comments" on public.monthly_report_comments;
drop policy if exists "staff write monthly comments" on public.monthly_report_comments;
create policy "staff manage monthly comments" on public.monthly_report_comments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
