-- Модель данных (словами):
--  • Профиль — пользователь сервиса, у него роль: user или admin.
--  • Период — месяц плана (сущность «сезон / период»); счета привязаны к периоду,
--    а не копируются в отдельные таблицы на каждый месяц.
--  • Счёт — выставленный дилеру счёт: срок резерва, число продлений (0–3).

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  phone text,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

create table public.periods (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null,                -- например «Ноябрь 2026»
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  period_id uuid not null references public.periods (id) on delete cascade,
  dealer_name text not null,
  invoice_no text not null,
  amount_usd numeric(12, 2) not null check (amount_usd >= 0),
  expires_on date not null,
  extensions smallint not null default 0 check (extensions between 0 and 3),
  created_at timestamptz not null default now()
);

create index on public.invoices (owner_id, expires_on);
create index on public.invoices (period_id);

-- Профиль создаётся автоматически при регистрации (Google и почта → один аккаунт по email)
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Роль проверяется на сервере (в базе), а не скрытием кнопок
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Доступ к таблицам через API только для вошедших пользователей (анонимам — ничего)
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.periods, public.invoices to authenticated;

alter table public.profiles enable row level security;
alter table public.periods  enable row level security;
alter table public.invoices enable row level security;

-- Пользователь видит и меняет только своё; админ видит всё
create policy "profiles: свой или админ" on public.profiles
  for select using (id = auth.uid() or public.is_admin());
create policy "profiles: свой телефон" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid() and role = (select role from public.profiles where id = auth.uid()));

create policy "periods: свои или админ" on public.periods
  for select using (owner_id = auth.uid() or public.is_admin());
create policy "periods: добавлять своё" on public.periods
  for insert with check (owner_id = auth.uid());
create policy "periods: менять своё" on public.periods
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "periods: удалять своё или админ" on public.periods
  for delete using (owner_id = auth.uid() or public.is_admin());

create policy "invoices: свои или админ" on public.invoices
  for select using (owner_id = auth.uid() or public.is_admin());
create policy "invoices: добавлять своё" on public.invoices
  for insert with check (owner_id = auth.uid());
create policy "invoices: менять своё" on public.invoices
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "invoices: удалять своё или админ" on public.invoices
  for delete using (owner_id = auth.uid() or public.is_admin());
