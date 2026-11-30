-- Permit the active administrator to delete client records, not staff accounts.
create policy "admin delete client profiles" on public.members for delete to authenticated
  using (public.is_admin() and role = 'member');
