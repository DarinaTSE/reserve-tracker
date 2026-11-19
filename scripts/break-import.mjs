// Показывает, что тест импорта ловит ошибку: на время запуска ломает правило в src/lib/importMerge.ts
// (импорт начинает перезаписывать заполненные поля), запускает тесты и ВОЗВРАЩАЕТ файл как был.
//   npm run test:break-import
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const file = "src/lib/importMerge.ts";
const original = readFileSync(file, "utf8");
const good = "if (isEmpty(existing[key]) && !isEmpty(incoming[key])) {";
const bad = "if (!isEmpty(incoming[key])) {";

if (!original.includes(good)) {
  console.error("Не нашёл правило в importMerge.ts: возможно, файл уже изменён. Проверьте git diff.");
  process.exit(2);
}

console.log(">>> Правило сломано нарочно: импорт теперь перезаписывает заполненные поля\n");
writeFileSync(file, original.replace(good, bad));
let status = 1;
try {
  status = spawnSync(process.execPath, ["./node_modules/vitest/vitest.mjs", "run", "src"], { stdio: "inherit" }).status ?? 1;
} finally {
  writeFileSync(file, original);
  console.log("\n>>> Файл importMerge.ts возвращён в исходное состояние");
}
process.exit(status);
