-- Найдено проверкой вторым пользователем: можно было добавить свой счёт в чужой период
-- (внешний ключ проверяет существование периода в обход RLS). Теперь счёт можно
-- добавить или перенести только в период, которым владеет тот же пользователь.

drop policy "invoices: добавлять своё" on public.invoices;
drop policy "invoices: менять своё" on public.invoices;

create policy "invoices: добавлять своё" on public.invoices
  for insert with check (
    owner_id = auth.uid()
    and exists (select 1 from public.periods p where p.id = period_id and p.owner_id = auth.uid())
  );
create policy "invoices: менять своё" on public.invoices
  for update using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and exists (select 1 from public.periods p where p.id = period_id and p.owner_id = auth.uid())
  );
