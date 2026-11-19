-- Пользователь может видеть только свои способы входа (чтобы экран знал, подтверждён ли телефон)
grant select (channel, value, confirmed_at) on public.login_methods to authenticated;
create policy "login_methods: читать свои" on public.login_methods
  for select to authenticated using (user_id = (select auth.uid()));
