import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type pg from "pg";
import { connect, expectDbError, newUser } from "./helpers";

// Платежи: переходы статусов и правила «только один раз».
// Каждый тест (кроме гонок) идёт в транзакции, которая откатывается.
//   MIGRATE=1 — черновая проверка: миграция применяется внутри транзакции теста и откатывается
// Нарочная поломка правила (только внутри транзакции теста), переменная BREAK:
//   pay-unique      — номер поступления можно записать дважды (О1)
//   pay-transition  — убрана проверка переходов (О2)
//   pay-link        — «Учтён» без счёта (О3)
//   confirm         — два одинаковых подтверждения суммы (О4)
//   rate            — два курса на одну дату (О5)
//   pay-access      — пользователь может вставлять, менять сумму и удалять платежи
//   pay-block       — проверка отклоняет и разрешённые переходы
//   invoice-unique  — два счёта с одной парой «дилер + номер» (О6)

const MIGRATION = "supabase/migrations/20261129180000_payments.sql";
const BREAKS: Record<string, string> = {
  "pay-unique": "alter table public.payments drop constraint payments_owner_receipt_key",
  "pay-transition": "drop trigger payments_guard on public.payments",
  "pay-link": "alter table public.payments drop constraint payments_accepted_has_invoice",
  confirm: "alter table public.amount_confirmations drop constraint amount_confirmations_once",
  rate: "alter table public.fx_rates drop constraint fx_rates_one_per_date",
  "invoice-unique": "drop index public.invoices_owner_dealer_no_key",
  "pay-block": `create or replace function public.payments_guard() returns trigger
    language plpgsql security definer set search_path = '' as $$
    begin raise exception 'broken' using errcode = '23514'; end $$`,
  "pay-access": `grant insert, update, delete on public.payments to authenticated;
    create policy "поломка: вставлять" on public.payments for insert with check (true);
    create policy "поломка: удалять" on public.payments for delete using (true)`,
};

const DAY = "2030-01-15";
let client: pg.Client;

beforeEach(async () => {
  client = await connect();
  await client.query("begin");
  if (process.env.MIGRATE) await client.query(readFileSync(MIGRATION, "utf8"));
  const b = BREAKS[process.env.BREAK ?? ""];
  if (b) await client.query(b);
});

afterEach(async () => {
  if (!client) return;
  await client.query("rollback").catch(() => {});
  await client.end().catch(() => {});
});

const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows[0];

async function asUser(uid: string) {
  await client.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: uid, role: "authenticated" }),
  ]);
  await client.query("set local role authenticated");
}
const asOwner = () => client.query("reset role");

async function setup(label = "p") {
  const user = await newUser(client, label);
  const period = (
    await one(
      "insert into public.periods (owner_id, name, starts_on, ends_on) values ($1,'Январь','2030-01-01','2030-01-31') returning id",
      [user],
    )
  ).id as string;
  const invoice = async (no: string) =>
    (
      await one(
        `insert into public.invoices (owner_id, period_id, dealer_name, invoice_no, amount_usd, expires_on)
         values ($1,$2,'Дилер А',$3,1000,'2030-01-20') returning id`,
        [user, period, no],
      )
    ).id as string;
  await client.query("insert into public.fx_rates (owner_id, rate_date, rate) values ($1,$2,500)", [user, DAY]);
  const imp = (await one("insert into public.statement_imports (owner_id) values ($1) returning id", [user]))
    .id as string;
  return { user, invoice, imp, inv: await invoice("1") };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const INSERT = `insert into public.payments
  (owner_id, import_id, receipt_no, paid_on, dealer_raw, order_raw, amount_kzt, rate, amount_usd, status, invoice_id)
  values ($1,$2,$3,$4,'Дилер А','1',50000,500,100,$5,$6) returning id`;
const args = (c: Ctx, no: string, status: string, inv: string | null) => [c.user, c.imp, no, DAY, status, inv];

async function pay(c: Ctx, status: "review" | "accepted" | "rejected", no = "K1") {
  const start = status === "accepted" ? "accepted" : "review";
  const id = (await one(INSERT, args(c, no, start, start === "accepted" ? c.inv : null))).id as string;
  if (status === "rejected") await client.query("update public.payments set status='rejected' where id=$1", [id]);
  return id;
}
const statusOf = async (id: string) => (await one("select status from public.payments where id=$1", [id])).status;

async function rejects(sql: string, params: unknown[], code = "23514") {
  const r = await expectDbError(client, sql, params, code);
  expect(r.got).toBe(r.expected);
}

describe("Платёж: разрешённые переходы", () => {
  it("вставка → Учтён", async () => {
    const c = await setup();
    expect(await statusOf(await pay(c, "accepted"))).toBe("accepted");
  });

  it("вставка → На проверке", async () => {
    const c = await setup();
    expect(await statusOf(await pay(c, "review"))).toBe("review");
  });

  it("На проверке → Учтён (пользователь привязывает к счёту)", async () => {
    const c = await setup();
    const id = await pay(c, "review");
    await asUser(c.user);
    const r = await client.query("update public.payments set status='accepted', invoice_id=$2 where id=$1", [id, c.inv]);
    expect(r.rowCount).toBe(1);
    expect(await statusOf(id)).toBe("accepted");
  });

  it("На проверке → Отклонён", async () => {
    const c = await setup();
    const id = await pay(c, "review");
    await asUser(c.user);
    await client.query("update public.payments set status='rejected' where id=$1", [id]);
    expect(await statusOf(id)).toBe("rejected");
  });

  it("Отклонён → На проверке", async () => {
    const c = await setup();
    const id = await pay(c, "rejected");
    await asUser(c.user);
    await client.query("update public.payments set status='review' where id=$1", [id]);
    expect(await statusOf(id)).toBe("review");
  });
});

describe("Платёж: запрещённые переходы (отклоняет база)", () => {
  it("Учтён → На проверке", async () => {
    const c = await setup();
    const id = await pay(c, "accepted");
    await rejects("update public.payments set status='review', invoice_id=null where id=$1", [id]);
  });

  it("Учтён → Отклонён", async () => {
    const c = await setup();
    const id = await pay(c, "accepted");
    await rejects("update public.payments set status='rejected', invoice_id=null where id=$1", [id]);
  });

  it("Учтён → другой счёт", async () => {
    const c = await setup();
    const id = await pay(c, "accepted");
    const other = await c.invoice("2");
    await rejects("update public.payments set invoice_id=$2 where id=$1", [id, other]);
  });

  it("у Учтённого нельзя изменить сумму", async () => {
    const c = await setup();
    const id = await pay(c, "accepted");
    await rejects("update public.payments set amount_kzt=100000, amount_usd=200 where id=$1", [id]);
  });

  it("Отклонён → Учтён", async () => {
    const c = await setup();
    const id = await pay(c, "rejected");
    await rejects("update public.payments set status='accepted', invoice_id=$2 where id=$1", [id, c.inv]);
  });

  it("повтор того же статуса: На проверке → На проверке", async () => {
    const c = await setup();
    const id = await pay(c, "review");
    await rejects("update public.payments set status='review' where id=$1", [id]);
  });

  it("повтор того же статуса: Отклонён → Отклонён", async () => {
    const c = await setup();
    const id = await pay(c, "rejected");
    await rejects("update public.payments set status='rejected' where id=$1", [id]);
  });

  it("создать сразу в «Отклонён» нельзя", async () => {
    const c = await setup();
    await rejects(INSERT, args(c, "K9", "rejected", null));
  });

  it("пользователь не может удалить платёж", async () => {
    const c = await setup();
    const id = await pay(c, "review");
    await asUser(c.user);
    await rejects("delete from public.payments where id=$1", [id], "42501");
  });

  it("пользователь не может изменить сумму", async () => {
    const c = await setup();
    const id = await pay(c, "review");
    await asUser(c.user);
    await rejects("update public.payments set status='rejected', amount_kzt=1 where id=$1", [id], "42501");
  });

  it("пользователь не может вставить платёж в обход функции", async () => {
    const c = await setup();
    await asUser(c.user);
    await rejects(INSERT, args(c, "K9", "review", null), "42501");
  });
});

describe("«Только один раз» и «только один»", () => {
  it("О1: один номер поступления — один платёж", async () => {
    const c = await setup();
    await pay(c, "review", "K1");
    await rejects(INSERT, args(c, "K1", "review", null), "23505");
  });

  it("О3: «Учтён» без счёта нельзя", async () => {
    const c = await setup();
    await rejects(INSERT, args(c, "K1", "accepted", null));
  });

  it("О3: у «На проверке» счёта нет", async () => {
    const c = await setup();
    await rejects(INSERT, args(c, "K1", "review", c.inv));
  });

  it("О4: одно подтверждение на оплаченную сумму и сумму счёта", async () => {
    const c = await setup();
    const sql =
      "insert into public.amount_confirmations (invoice_id, owner_id, paid_usd, invoice_amount_usd) values ($1,$2,200,1000)";
    await client.query(sql, [c.inv, c.user]);
    await rejects(sql, [c.inv, c.user], "23505");
  });

  it("О5: один курс на дату", async () => {
    const c = await setup();
    await rejects("insert into public.fx_rates (owner_id, rate_date, rate) values ($1,$2,501)", [c.user, DAY], "23505");
  });

  it("О6: один счёт с парой «дилер + номер» у пользователя", async () => {
    const c = await setup();
    await rejects(
      `insert into public.invoices (owner_id, period_id, dealer_name, invoice_no, amount_usd, expires_on)
       select owner_id, period_id, dealer_name, invoice_no, amount_usd, expires_on from public.invoices where id=$1`,
      [c.inv],
      "23505",
    );
  });

  it("счёт с платежом удалить нельзя", async () => {
    const c = await setup();
    await pay(c, "accepted");
    await rejects("delete from public.invoices where id=$1", [c.inv], "23503");
  });
});

describe("Доступ", () => {
  it("платёж нельзя привязать к чужому счёту", async () => {
    const a = await setup("a");
    const b = await setup("b");
    const id = await pay(a, "review");
    await rejects("update public.payments set status='accepted', invoice_id=$2 where id=$1", [id, b.inv]);
  });

  it("другой пользователь не видит и не меняет платёж", async () => {
    const a = await setup("a");
    const b = await setup("b");
    const id = await pay(a, "review");
    await asUser(b.user);
    expect((await client.query("select id from public.payments where id=$1", [id])).rowCount).toBe(0);
    expect((await client.query("update public.payments set status='rejected' where id=$1", [id])).rowCount).toBe(0);
  });
});

describe("Запись выписки одной операцией", () => {
  const row = (no: string, c: Ctx, over: object = {}) => ({
    receipt_no: no,
    paid_on: "2030-01-16",
    dealer: "Дилер А",
    order: "1",
    amount_kzt: 50000,
    status: "accepted",
    invoice_id: c.inv,
    reason: null,
    ...over,
  });
  const call = (rows: object[], rate: number) =>
    one("select public.import_statement($1::jsonb, $2::jsonb, 0, 0) as r", [
      JSON.stringify(rows),
      JSON.stringify({ "2030-01-16": rate }),
    ]).then((x) => x.r as { added: number; repeats: number });
  const count = async (user: string) =>
    (await one("select count(*)::int as n from public.payments where owner_id=$1", [user])).n as number;

  it("повторный вызов не создаёт вторую запись", async () => {
    const c = await setup();
    await asUser(c.user);
    expect(await call([row("K1", c)], 500)).toEqual({ added: 1, repeats: 0 });
    expect(await call([row("K1", c)], 500)).toEqual({ added: 0, repeats: 1 });
    expect(await count(c.user)).toBe(1);
    const imports = await one("select count(*)::int as n from public.statement_imports where owner_id=$1", [c.user]);
    expect(imports.n).toBe(2); // одна из setup и одна от первого вызова; пустая не создаётся
  });

  it("другой курс на сохранённую дату: не записано ничего", async () => {
    const c = await setup();
    await asUser(c.user);
    await call([row("K1", c)], 500);
    await rejects(
      "select public.import_statement($1::jsonb, $2::jsonb, 0, 0)",
      [JSON.stringify([row("K2", c)]), JSON.stringify({ "2030-01-16": 501 })],
      "P0001",
    );
    expect(await count(c.user)).toBe(1);
  });

  it("ошибка в одной строке: не записано ничего", async () => {
    const c = await setup();
    await asUser(c.user);
    await rejects(
      "select public.import_statement($1::jsonb, $2::jsonb, 0, 0)",
      [
        JSON.stringify([row("K1", c), row("K2", c, { status: "rejected", invoice_id: null })]),
        JSON.stringify({ "2030-01-16": 500 }),
      ],
      "23514",
    );
    expect(await count(c.user)).toBe(0);
  });
});

// Два одновременных запроса: нужны настоящие записи, поэтому тестовый пользователь создаётся и потом удаляется.
// В черновом режиме и при нарочной поломке пропускается: незакоммиченные изменения не видны второму соединению.
describe.skipIf(process.env.MIGRATE || process.env.BREAK)("Гонки: два соединения", () => {
  async function race(first: (c: Ctx) => Promise<[string, unknown[]]>) {
    const c = await setup("race");
    const [sql, params] = await first(c);
    await client.query("commit");
    const other = await connect();
    try {
      await client.query("begin");
      await client.query(sql, params);
      await other.query("begin");
      const second = other.query(sql, params).then(
        () => "записано",
        (e: { code?: string }) => e.code,
      );
      await new Promise((r) => setTimeout(r, 1500));
      await client.query("commit");
      return await second;
    } finally {
      await other.query("rollback").catch(() => {});
      await other.end();
      await client.query("rollback").catch(() => {});
      await client.query("delete from public.payments where owner_id=$1", [c.user]);
      await client.query("delete from public.invoices where owner_id=$1", [c.user]);
      await client.query("delete from auth.users where id=$1", [c.user]);
      await client.query("begin");
    }
  }

  it("О1: два одновременных запроса записывают номер один раз", async () => {
    expect(await race(async (c) => [INSERT, args(c, "K1", "review", null)])).toBe("23505");
  });

  it("О2: два одновременных отклонения проходят один раз", async () => {
    expect(
      await race(async (c) => ["update public.payments set status='rejected' where id=$1", [await pay(c, "review")]]),
    ).toBe("23514");
  });
});
