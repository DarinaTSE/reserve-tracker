import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type pg from "pg";
import { connect, expectDbError, newUser } from "./helpers";

// Проверка 2. Второй активный период не создаётся, а период со счетами удалить нельзя.
// Чтобы показать, что тест ловит ошибку, правило можно сломать нарочно (только внутри транзакции теста):
//   BREAK=active  — убирает уникальность «один активный период»
//   BREAK=delete  — возвращает каскадное удаление счетов вместе с периодом

let client: pg.Client;

beforeEach(async () => {
  client = await connect();
  await client.query("begin");
  if (process.env.BREAK === "active") {
    await client.query("drop index public.periods_one_active_per_owner");
  }
  if (process.env.BREAK === "delete") {
    await client.query(`alter table public.invoices drop constraint invoices_period_id_fkey,
      add constraint invoices_period_id_fkey foreign key (period_id) references public.periods (id) on delete cascade`);
  }
});

afterEach(async () => {
  if (!client) return;
  await client.query("rollback").catch(() => {});
  await client.end().catch(() => {});
});

const addPeriod = (owner: string, name: string, active: boolean) =>
  client
    .query(
      `insert into public.periods (owner_id, name, starts_on, ends_on, is_active)
       values ($1, $2, '2030-01-01', '2030-01-31', $3) returning id`,
      [owner, name, active],
    )
    .then((r) => r.rows[0].id as string);

describe("Проверка 2. Активный период и связанные записи", () => {
  it("второй активный период у того же пользователя не создаётся", async () => {
    const u = await newUser(client);
    await addPeriod(u, "Январь", true);
    const r = await expectDbError(
      client,
      `insert into public.periods (owner_id, name, starts_on, ends_on, is_active)
       values ($1, 'Февраль', '2030-02-01', '2030-02-28', true)`,
      [u],
      "23505",
    );
    expect(r.got).toBe(r.expected);
  });

  it("неактивных периодов может быть сколько угодно, а у другого пользователя свой активный", async () => {
    const u1 = await newUser(client, "a");
    const u2 = await newUser(client, "b");
    await addPeriod(u1, "Январь", true);
    await addPeriod(u1, "Февраль", false);
    await addPeriod(u1, "Март", false);
    await expect(addPeriod(u2, "Январь", true)).resolves.toBeTruthy();
  });

  it("период со счетами удалить нельзя", async () => {
    const u = await newUser(client);
    const p = await addPeriod(u, "Январь", false);
    await client.query(
      `insert into public.invoices (owner_id, period_id, dealer_name, invoice_no, amount_usd, expires_on)
       values ($1, $2, 'Дилер А', '1', 100, '2030-01-10')`,
      [u, p],
    );
    const r = await expectDbError(client, "delete from public.periods where id = $1", [p], "23503");
    expect(r.got).toBe(r.expected);
    const { rows } = await client.query("select count(*)::int as n from public.invoices where period_id = $1", [p]);
    expect(rows[0].n).toBe(1);
  });

  it("пустой период удалить можно", async () => {
    const u = await newUser(client);
    const p = await addPeriod(u, "Январь", false);
    const res = await client.query("delete from public.periods where id = $1", [p]);
    expect(res.rowCount).toBe(1);
  });
});
