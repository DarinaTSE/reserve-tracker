import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type pg from "pg";
import { breakFunction, connect, expectDbError, newUser } from "./helpers";

// Проверка 3. Неподтверждённый способ входа не привязывается к существующему аккаунту.
// Проверка 4. Код срабатывает один раз, истекает и подтверждает только тот номер/почту, на которые выпущен.
//
// Нарочная поломка правила (только внутри транзакции теста), переменная BREAK:
//   link       — способ входа начинает вести к аккаунту без подтверждения
//   once       — код перестаёт «сгорать» после использования
//   expiry     — срок жизни кода не проверяется
//   recipient  — код подходит любому получателю
//   attempts   — нет блокировки после 5 неверных попыток

let client: pg.Client;
const PHONE = "+7 701 111 22 33";
const OTHER_PHONE = "+7 702 999 88 77";

beforeEach(async () => {
  client = await connect();
  await client.query("begin");
  const b = process.env.BREAK;
  if (b === "link") {
    await breakFunction(client, "public.account_for_login(text,text)", [
      ["and confirmed_at is not null", ""],
      ["and email_confirmed_at is not null", ""],
    ]);
  }
  if (b === "once") {
    await breakFunction(client, "public.verify_code(text,text,text)", [
      ["update public.verification_codes set used_at = now() where id = v.id;", "perform 1;"],
    ]);
  }
  if (b === "expiry") {
    await breakFunction(client, "public.verify_code(text,text,text)", [
      ["if v.expires_at <= now() then return false; end if;", ""],
    ]);
  }
  if (b === "recipient") {
    await breakFunction(client, "public.verify_code(text,text,text)", [
      ["where channel = p_channel and recipient = r and used_at is null", "where channel = p_channel and used_at is null"],
    ]);
  }
  if (b === "attempts") {
    await breakFunction(client, "public.verify_code(text,text,text)", [
      ["if v.attempts >= 5 then return false; end if;", ""],
    ]);
  }
});

afterEach(async () => {
  if (!client) return;
  await client.query("rollback").catch(() => {});
  await client.end().catch(() => {});
});

const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows[0];
const issue = async (channel: string, to: string) =>
  (await one("select public.issue_code($1, $2) as c", [channel, to])).c as string;
const verify = async (channel: string, to: string, code: string) =>
  (await one("select public.verify_code($1, $2, $3) as ok", [channel, to, code])).ok as boolean;
const wrongCode = (code: string) => (code === "000000" ? "111111" : "000000");

describe("Проверка 3. Неподтверждённый способ входа не привязывается к аккаунту", () => {
  it("телефон, добавленный без подтверждения, не ведёт ни к какому аккаунту", async () => {
    const u = await newUser(client);
    await client.query("select public.add_login_method($1, 'phone', $2)", [u, PHONE]);
    const r = await one("select public.account_for_login('phone', $1) as id", [PHONE]);
    expect(r.id).toBeNull();
  });

  it("неверный код не подтверждает телефон и не привязывает его", async () => {
    const u = await newUser(client);
    await client.query("select public.add_login_method($1, 'phone', $2)", [u, PHONE]);
    const code = await issue("phone", PHONE);
    const ok = await one("select public.confirm_login_method($1, 'phone', $2, $3) as ok", [u, PHONE, wrongCode(code)]);
    expect(ok.ok).toBe(false);
    const r = await one("select public.account_for_login('phone', $1) as id", [PHONE]);
    expect(r.id).toBeNull();
  });

  it("верный код подтверждает телефон, и он ведёт к своему аккаунту", async () => {
    const u = await newUser(client);
    await client.query("select public.add_login_method($1, 'phone', $2)", [u, PHONE]);
    const code = await issue("phone", PHONE);
    const ok = await one("select public.confirm_login_method($1, 'phone', $2, $3) as ok", [u, PHONE, code]);
    expect(ok.ok).toBe(true);
    const r = await one("select public.account_for_login('phone', $1) as id", [PHONE]);
    expect(r.id).toBe(u);
  });

  it("неподтверждённая почта не считается способом входа, подтверждённая — считается", async () => {
    const u = await newUser(client);
    const { email } = await one("select email from auth.users where id = $1", [u]);
    expect((await one("select public.account_for_login('email', $1) as id", [email])).id).toBeNull();
    await client.query("update auth.users set email_confirmed_at = now() where id = $1", [u]);
    expect((await one("select public.account_for_login('email', $1) as id", [email])).id).toBe(u);
  });

  it("номер, подтверждённый одним аккаунтом, нельзя подтвердить вторым", async () => {
    const u1 = await newUser(client, "a");
    const u2 = await newUser(client, "b");
    await client.query("select public.add_login_method($1, 'phone', $2)", [u1, PHONE]);
    await client.query("select public.confirm_login_method($1, 'phone', $2, $3)", [u1, PHONE, await issue("phone", PHONE)]);
    await client.query("select public.add_login_method($1, 'phone', $2)", [u2, PHONE]);
    const code2 = await issue("phone", PHONE);
    const r = await expectDbError(client, "select public.confirm_login_method($1, 'phone', $2, $3)", [u2, PHONE, code2], "23505");
    expect(r.got).toBe(r.expected);
    expect((await one("select public.account_for_login('phone', $1) as id", [PHONE])).id).toBe(u1);
  });
});

describe("Проверка 4. Одноразовый код: один раз, срок жизни, только свой получатель", () => {
  it("код срабатывает один раз", async () => {
    const code = await issue("phone", PHONE);
    expect(await verify("phone", PHONE, code)).toBe(true);
    expect(await verify("phone", PHONE, code)).toBe(false);
  });

  it("истёкший код не подходит", async () => {
    const code = await issue("phone", PHONE);
    await client.query("update public.verification_codes set expires_at = now() - interval '1 minute'");
    expect(await verify("phone", PHONE, code)).toBe(false);
  });

  it("код подтверждает только тот номер или почту, на которые выпущен", async () => {
    const code = await issue("phone", PHONE);
    expect(await verify("phone", OTHER_PHONE, code)).toBe(false);
    expect(await verify("email", "someone@example.invalid", code)).toBe(false);
    expect(await verify("phone", PHONE, code)).toBe(true);
  });

  it("новый код отменяет старый", async () => {
    const c1 = await issue("phone", PHONE);
    const c2 = await issue("phone", PHONE);
    if (c1 !== c2) expect(await verify("phone", PHONE, c1)).toBe(false);
    expect(await verify("phone", PHONE, c2)).toBe(true);
  });

  it("после 5 неверных попыток код блокируется", async () => {
    const code = await issue("phone", PHONE);
    for (let i = 0; i < 5; i++) expect(await verify("phone", PHONE, wrongCode(code))).toBe(false);
    expect(await verify("phone", PHONE, code)).toBe(false);
  });
});
