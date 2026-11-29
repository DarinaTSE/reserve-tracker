// Запуск тестов базы с нарочно сломанным правилом:  npm run test:db:break -- <имя>
// имена: active, delete (проверка 2); link (проверка 3); once, expiry, recipient, attempts (проверка 4)
// pay-unique, pay-transition, pay-link, confirm, rate, pay-access, invoice-unique, pay-block — платежи (tests/db/payments.test.ts)
import { spawnSync } from "node:child_process";

const name = process.argv[2];
const known = ["active", "delete", "link", "once", "expiry", "recipient", "attempts",
  "pay-unique", "pay-transition", "pay-link", "confirm", "rate", "pay-access", "invoice-unique", "pay-block"];
if (!known.includes(name)) {
  console.error(`Укажите, какое правило сломать: ${known.join(", ")}`);
  process.exit(2);
}
console.log(`>>> Правило «${name}» сломано нарочно (внутри временной транзакции, в базе ничего не меняется)\n`);
const r = spawnSync(
  process.execPath,
  ["--env-file=.env.local", "./node_modules/vitest/vitest.mjs", "run", "tests/db"],
  { stdio: "inherit", env: { ...process.env, BREAK: name } },
);
process.exit(r.status ?? 1);
