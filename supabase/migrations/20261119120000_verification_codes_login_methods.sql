-- Задание 18 (уровень 3): вход по телефону с подтверждением кодом.
-- Правила (их проверяют автотесты, см. tests/db/):
--  1. Код одноразовый: после успешной проверки повторно не срабатывает.
--  2. Код живёт 5 минут и после этого не подходит.
--  3. Код подтверждает только тот номер или почту, на которые он выпущен.
--  4. После 5 неверных попыток код блокируется.
--  5. Способ входа (телефон/почта) привязывается к аккаунту только после подтверждения кодом;
--     неподтверждённый способ ни к какому аккаунту не ведёт.
-- Все функции доступны только серверу (service_role), клиентскому коду — нет.

create extension if not exists pgcrypto with schema extensions;

create table public.login_methods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  channel text not null check (channel in ('phone', 'email')),
  value text not null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index login_methods_user_value on public.login_methods (user_id, channel, value);
-- один подтверждённый номер/почта принадлежит только одному аккаунту (чужой номер не «украсть»)
create unique index login_methods_confirmed_unique on public.login_methods (channel, value) where confirmed_at is not null;

create table public.verification_codes (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('phone', 'email')),
  recipient text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts smallint not null default 0,
  created_at timestamptz not null default now()
);
create index on public.verification_codes (channel, recipient, created_at desc);

alter table public.login_methods enable row level security;
alter table public.verification_codes enable row level security;
revoke all on public.login_methods, public.verification_codes from anon, authenticated;

-- Приведение номера к виду +77011234567 и почты к нижнему регистру
create function public.normalize_recipient(p_channel text, p_value text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text;
begin
  if p_channel = 'email' then
    if p_value !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'bad email' using errcode = '22023';
    end if;
    return lower(trim(p_value));
  elsif p_channel = 'phone' then
    d := regexp_replace(p_value, '\D', '', 'g');
    if length(d) < 10 or length(d) > 15 then
      raise exception 'bad phone' using errcode = '22023';
    end if;
    return '+' || d;
  end if;
  raise exception 'bad channel' using errcode = '22023';
end $$;

-- Выпуск кода (вызывает сервер перед отправкой в WhatsApp/SMS/почту). Старые коды получателя гасятся.
create function public.issue_code(p_channel text, p_recipient text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r text := public.normalize_recipient(p_channel, p_recipient);
  b bytea := extensions.gen_random_bytes(4);
  n bigint;
  code text;
  cid uuid := gen_random_uuid();
begin
  if (select count(*) from public.verification_codes
      where channel = p_channel and recipient = r and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many codes' using errcode = '54000';
  end if;
  n := (get_byte(b, 0)::bigint * 16777216 + get_byte(b, 1) * 65536 + get_byte(b, 2) * 256 + get_byte(b, 3)) % 1000000;
  code := lpad(n::text, 6, '0');
  update public.verification_codes set used_at = now()
    where channel = p_channel and recipient = r and used_at is null;
  insert into public.verification_codes (id, channel, recipient, code_hash, expires_at)
    values (cid, p_channel, r, encode(extensions.digest(code || ':' || cid::text, 'sha256'), 'hex'),
            now() + interval '5 minutes');
  return code;
end $$;

-- Проверка кода: true только если код верный, свежий, ещё не использован и выпущен именно для этого получателя
create function public.verify_code(p_channel text, p_recipient text, p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  r text := public.normalize_recipient(p_channel, p_recipient);
  v public.verification_codes;
begin
  select * into v from public.verification_codes
    where channel = p_channel and recipient = r and used_at is null
    order by created_at desc limit 1 for update;
  if not found then return false; end if;
  if v.expires_at <= now() then return false; end if;
  if v.attempts >= 5 then return false; end if;
  if v.code_hash = encode(extensions.digest(p_code || ':' || v.id::text, 'sha256'), 'hex') then
    update public.verification_codes set used_at = now() where id = v.id;
    return true;
  end if;
  update public.verification_codes set attempts = attempts + 1 where id = v.id;
  return false;
end $$;

-- Добавить способ входа аккаунту: он «ожидает подтверждения» и ещё никуда не ведёт
create function public.add_login_method(p_user uuid, p_channel text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.login_methods (user_id, channel, value)
  values (p_user, p_channel, public.normalize_recipient(p_channel, p_value))
  on conflict (user_id, channel, value) do nothing;
end $$;

-- Подтвердить способ входа кодом
create function public.confirm_login_method(p_user uuid, p_channel text, p_value text, p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v text := public.normalize_recipient(p_channel, p_value);
begin
  if not exists (select 1 from public.login_methods where user_id = p_user and channel = p_channel and value = v) then
    return false;
  end if;
  if not public.verify_code(p_channel, v, p_code) then
    return false;
  end if;
  update public.login_methods set confirmed_at = now()
    where user_id = p_user and channel = p_channel and value = v and confirmed_at is null;
  return true;
end $$;

-- Какой аккаунт соответствует способу входа: только если способ ПОДТВЕРЖДЁН (иначе null)
create function public.account_for_login(p_channel text, p_value text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v text := public.normalize_recipient(p_channel, p_value);
  uid uuid;
begin
  select user_id into uid from public.login_methods
    where channel = p_channel and value = v and confirmed_at is not null;
  if uid is null and p_channel = 'email' then
    select id into uid from auth.users where lower(email) = v and email_confirmed_at is not null;
  end if;
  return uid;
end $$;

revoke all on function public.normalize_recipient(text, text) from public, anon, authenticated;
revoke all on function public.issue_code(text, text) from public, anon, authenticated;
revoke all on function public.verify_code(text, text, text) from public, anon, authenticated;
revoke all on function public.add_login_method(uuid, text, text) from public, anon, authenticated;
revoke all on function public.confirm_login_method(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.account_for_login(text, text) from public, anon, authenticated;
grant execute on function public.normalize_recipient(text, text) to service_role;
grant execute on function public.issue_code(text, text) to service_role;
grant execute on function public.verify_code(text, text, text) to service_role;
grant execute on function public.add_login_method(uuid, text, text) to service_role;
grant execute on function public.confirm_login_method(uuid, text, text, text) to service_role;
grant execute on function public.account_for_login(text, text) to service_role;
