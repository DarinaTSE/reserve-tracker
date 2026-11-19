import pg from "pg";

// Тесты базы идут по строке подключения из .env.local (DATABASE_URL). Её значение нигде не печатается.
// Каждый тест выполняется в транзакции, которая в конце ОТКАТЫВАЕТСЯ: в базе ничего не остаётся.

export async function connect(): Promise<pg.Client> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "Нет DATABASE_URL в .env.local. Supabase → Connect → Session pooler → скопируйте строку и подставьте пароль базы.",
    );
  }
  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  return client;
}

export async function newUser(client: pg.Client, label = "t"): Promise<string> {
  const { rows } = await client.query(
    `insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
     values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
             $1 || '-' || gen_random_uuid() || '@example.invalid', now(), now())
     returning id`,
    [label],
  );
  return rows[0].id as string;
}

// Нарочная поломка правила: берём текст функции из базы, меняем фрагмент и пересоздаём функцию
// внутри транзакции теста (после теста всё откатывается, в базе функция остаётся целой).
export async function breakFunction(client: pg.Client, signature: string, edits: [string, string][]) {
  const { rows } = await client.query("select pg_get_functiondef($1::regprocedure) as def", [signature]);
  let def = rows[0].def as string;
  for (const [from, to] of edits) {
    if (!def.includes(from)) throw new Error(`breakFunction: фрагмент не найден в ${signature}: ${from}`);
    def = def.replace(from, to);
  }
  await client.query(def);
}

export async function expectDbError(client: pg.Client, sql: string, params: unknown[], code: string) {
  await client.query("savepoint s");
  let got: string | null = null;
  try {
    await client.query(sql, params);
  } catch (e) {
    got = (e as { code?: string }).code ?? "unknown";
  }
  await client.query("rollback to savepoint s");
  return { got, expected: code };
}
