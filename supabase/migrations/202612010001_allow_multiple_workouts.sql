-- Keep each workout independently, including workouts in the same session.
alter table public.workout_records
  drop constraint if exists workout_records_member_id_workout_date_session_key;
