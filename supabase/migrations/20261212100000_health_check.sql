-- Задание 30: честный /api/health. Функция отвечает true, только если база реально выполнила запрос.
-- Данных не читает и не пишет, поэтому безопасна для гостей (anon): без неё проверку пришлось бы делать с ключом доступа к таблицам.
create function public.health_check() returns boolean
language sql stable security invoker set search_path = '' as $$
  select true;
$$;

revoke all on function public.health_check() from public;
grant execute on function public.health_check() to anon, authenticated;
