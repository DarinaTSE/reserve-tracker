-- Разбор вечерней выписки (docs/spec-key-feature.md, разделы 4, 5.7 и 7.1).
-- Все правила «только один раз» и «только один» обеспечивает база.

-- Вид поставки у счёта
alter table public.invoices add column supply_type text
  constraint invoices_supply_type_check check (supply_type in ('kz', 'rf', 'both', 'cn_order', 'rf_order'));

-- Выписка: порция вставленных строк
create table public.statement_imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  added int not null default 0,
  repeats int not null default 0,
  foreign_count int not null default 0,
  created_at timestamptz not null default now()
);

-- О5. Один курс на дату у пользователя
create table public.fx_rates (
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  rate_date date not null,
  rate numeric(10, 4) not null check (rate > 0),
  created_at timestamptz not null default now(),
  constraint fx_rates_one_per_date unique (owner_id, rate_date),
  constraint fx_rates_value unique (owner_id, rate_date, rate)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  import_id uuid not null references public.statement_imports (id) on delete cascade,
  receipt_no text not null check (receipt_no <> '' and receipt_no = btrim(receipt_no)),
  paid_on date not null,
  dealer_raw text not null,
  order_raw text not null,
  amount_kzt numeric(14, 2) not null check (amount_kzt > 0),
  rate numeric(10, 4) not null,
  amount_usd numeric(14, 2) not null,
  status text not null check (status in ('review', 'accepted', 'rejected')),
  review_reason text,
  -- без каскада: счёт с платежами удалить нельзя («no action» не мешает удалению всего аккаунта)
  invoice_id uuid references public.invoices (id),
  created_at timestamptz not null default now(),
  -- О1. Один номер поступления = один платёж у пользователя
  constraint payments_owner_receipt_key unique (owner_id, receipt_no),
  -- О3. «Учтён» имеет счёт, остальные статусы счёта не имеют
  constraint payments_accepted_has_invoice check ((status = 'accepted') = (invoice_id is not null)),
  constraint payments_usd_matches_rate check (amount_usd = round(amount_kzt / rate, 2)),
  -- курс платежа совпадает с сохранённым курсом этой даты
  constraint payments_rate_fkey foreign key (owner_id, paid_on, rate)
    references public.fx_rates (owner_id, rate_date, rate)
);

create index on public.payments (owner_id, paid_on);
create index on public.payments (invoice_id);

-- О4. Одно подтверждение на оплаченную сумму и сумму счёта
create table public.amount_confirmations (
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  paid_usd numeric(14, 2) not null,
  invoice_amount_usd numeric(12, 2) not null,
  created_at timestamptz not null default now(),
  constraint amount_confirmations_once unique (invoice_id, paid_usd, invoice_amount_usd)
);

-- О2. Разрешённые переходы; всё остальное отклоняется для любого, кто пишет в таблицу
create function public.payments_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'rejected' then
      raise exception 'payment_transition: нельзя создать сразу отклонённый платёж' using errcode = '23514';
    end if;
  else
    if not (
      (old.status = 'review' and new.status in ('accepted', 'rejected'))
      or (old.status = 'rejected' and new.status = 'review')
    ) then
      raise exception 'payment_transition: переход % -> % запрещён', old.status, new.status using errcode = '23514';
    end if;
    if (to_jsonb(new) - 'status' - 'invoice_id') is distinct from (to_jsonb(old) - 'status' - 'invoice_id') then
      raise exception 'payment_transition: данные платежа не меняются' using errcode = '23514';
    end if;
  end if;
  if new.invoice_id is not null and not exists (
    select 1 from public.invoices i where i.id = new.invoice_id and i.owner_id = new.owner_id
  ) then
    raise exception 'payment_invoice_owner: счёт принадлежит другому пользователю' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger payments_guard before insert or update on public.payments
  for each row execute function public.payments_guard();

-- Запись выписки одной операцией: всё или ничего
create function public.import_statement(p_rows jsonb, p_rates jsonb, p_repeats int, p_foreign int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  imp uuid;
  r record;
  v_given numeric(10, 4);
  v_rate numeric(10, 4);
  v_added int := 0;
  v_repeats int := 0;
  n int;
begin
  if uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  insert into public.statement_imports (owner_id) values (uid) returning id into imp;

  for r in
    select * from jsonb_to_recordset(p_rows) as x(
      receipt_no text, paid_on date, dealer text, "order" text, amount_kzt numeric,
      status text, invoice_id uuid, reason text)
  loop
    if exists (select 1 from public.payments p where p.owner_id = uid and p.receipt_no = r.receipt_no) then
      v_repeats := v_repeats + 1;
      continue;
    end if;

    v_given := (p_rates ->> r.paid_on::text)::numeric;
    if v_given is not null then
      insert into public.fx_rates (owner_id, rate_date, rate) values (uid, r.paid_on, v_given)
      on conflict (owner_id, rate_date) do nothing;
    end if;
    select f.rate into v_rate from public.fx_rates f where f.owner_id = uid and f.rate_date = r.paid_on;
    if v_rate is null then
      raise exception 'rate_missing: %', r.paid_on;
    end if;
    if v_given is not null and v_given <> v_rate then
      raise exception 'rate_conflict: %', r.paid_on;
    end if;

    insert into public.payments (owner_id, import_id, receipt_no, paid_on, dealer_raw, order_raw,
      amount_kzt, rate, amount_usd, status, review_reason, invoice_id)
    values (uid, imp, r.receipt_no, r.paid_on, r.dealer, r."order",
      r.amount_kzt, v_rate, round(r.amount_kzt::numeric(14, 2) / v_rate, 2), r.status, r.reason, r.invoice_id)
    on conflict (owner_id, receipt_no) do nothing;
    get diagnostics n = row_count;
    v_added := v_added + n;
    v_repeats := v_repeats + 1 - n;
  end loop;

  if v_added = 0 then
    delete from public.statement_imports where id = imp;
  else
    update public.statement_imports
      set added = v_added, repeats = v_repeats + p_repeats, foreign_count = p_foreign
      where id = imp;
  end if;
  return jsonb_build_object('added', v_added, 'repeats', v_repeats + p_repeats);
end $$;

-- Права. Сначала убираем всё, что Supabase мог выдать по умолчанию.
revoke all on public.statement_imports, public.fx_rates, public.payments, public.amount_confirmations
  from anon, authenticated;
grant select on public.statement_imports, public.fx_rates, public.payments to authenticated;
grant update (status, invoice_id) on public.payments to authenticated;
grant select, insert, delete on public.amount_confirmations to authenticated;

revoke all on function public.import_statement(jsonb, jsonb, int, int) from public, anon;
grant execute on function public.import_statement(jsonb, jsonb, int, int) to authenticated;
revoke all on function public.payments_guard() from public, anon, authenticated;

alter table public.statement_imports   enable row level security;
alter table public.fx_rates             enable row level security;
alter table public.payments             enable row level security;
alter table public.amount_confirmations enable row level security;

create policy "imports: свои или админ" on public.statement_imports
  for select using (owner_id = auth.uid() or public.is_admin());
create policy "rates: свои или админ" on public.fx_rates
  for select using (owner_id = auth.uid() or public.is_admin());
create policy "payments: свои или админ" on public.payments
  for select using (owner_id = auth.uid() or public.is_admin());
create policy "payments: менять своё" on public.payments
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy "confirmations: свои или админ" on public.amount_confirmations
  for select using (owner_id = auth.uid() or public.is_admin());
create policy "confirmations: добавлять своё" on public.amount_confirmations
  for insert with check (
    owner_id = auth.uid()
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.owner_id = auth.uid())
  );
create policy "confirmations: удалять своё" on public.amount_confirmations
  for delete using (owner_id = auth.uid());
