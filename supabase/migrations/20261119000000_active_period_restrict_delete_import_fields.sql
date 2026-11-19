-- Задание 18 (уровень 3): правила данных, которые проверяют автотесты

-- 1. Активный период: не больше одного на пользователя (проверяет сама база)
alter table public.periods add column is_active boolean not null default false;
create unique index periods_one_active_per_owner on public.periods (owner_id) where is_active;

update public.periods p set is_active = true
from (select distinct on (owner_id) id from public.periods order by owner_id, starts_on desc) x
where p.id = x.id;

-- 2. Период со счетами удалить нельзя (раньше счета удалялись каскадом)
alter table public.invoices drop constraint invoices_period_id_fkey;
alter table public.invoices
  add constraint invoices_period_id_fkey foreign key (period_id) references public.periods (id) on delete restrict;

-- 3. Поля, которые импорт может заполнять, если они пустые
alter table public.invoices add column comment text, add column shipment_status text;

-- 4. Ключ для сопоставления строк импорта с существующими счетами
create unique index invoices_owner_dealer_no_key on public.invoices (owner_id, dealer_name, invoice_no);
