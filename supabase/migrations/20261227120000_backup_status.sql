SET lock_timeout = '5s';
-- Тип: АДДИТИВНАЯ миграция (новая таблица, существующие таблицы не трогаются).
-- Порядок: копия базы (reserve-tracker-preview) → продакшн (ночью или по явному «да») → только потом код, который читает таблицу.
-- Одна строка (id = 1): дата последней УСПЕШНОЙ копии. Пишет ночной workflow .github/workflows/backup.yml под ролью postgres,
-- читает только админ (RLS + is_admin()); обычный пользователь и гость таблицу не видят.
create table public.backup_status (
  id int primary key default 1 check (id = 1),
  last_success_at timestamptz,
  file_name text,
  size_bytes bigint
);

alter table public.backup_status enable row level security;
grant select on public.backup_status to authenticated;

create policy "backup_status: читает только админ" on public.backup_status
  for select using (public.is_admin());
