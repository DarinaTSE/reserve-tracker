// Сквозной тест главного сценария: вставить выписку → записать платёж → перезагрузить страницу → платёж на месте.
// Второй тест: если запись не прошла, человек видит ошибку, и в базе ничего нет.
import { expect, test, type Page } from "@playwright/test";

const email = process.env.TEST_USER_EMAIL ?? "e2e@example.test";
const password = process.env.TEST_USER_PASSWORD ?? "";
const bypass = process.env.VERCEL_BYPASS;

async function login(page: Page) {
  // ключ обхода защиты Vercel ставит cookie один раз; на локальном адресе он не нужен
  const first = bypass ? `/?x-vercel-protection-bypass=${bypass}&x-vercel-set-bypass-cookie=true` : "/";
  await page.goto(first);
  await page.getByLabel("Почта").fill(email);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByLabel("Пароль")).toHaveCount(0); // вход завершён, сессия сохранена
  await page.goto("/statement");
  await expect(page.getByRole("heading", { name: "Вечерняя выписка" })).toBeVisible();
}

function newReceipt() {
  return `К30008${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
}

async function fillAndCheck(page: Page, receipt: string) {
  const head = "Номер поступления;Дата;Дилер;Номер заказа;Сумма KZT";
  await page.locator("#text").fill(`${head}\n${receipt};01.12.2026;ТОО Тест Альфа;2001;5000000`);
  await page.getByRole("button", { name: "Проверить строки" }).click();
  await expect(page.getByText("Проверьте перед записью")).toBeVisible();
  const rate = page.locator("#rate-2026-12-01");
  if (await rate.isEnabled()) await rate.fill("500");
  await page.getByLabel("Курс и суммы в долларах проверены").check();
}

test("записанный платёж есть после перезагрузки страницы", async ({ page }) => {
  const receipt = newReceipt();
  await login(page);
  await fillAndCheck(page, receipt);

  // запрос на запись должен реально уйти и вернуть успех, иначе тест падает
  const saved = page.waitForResponse((r) => r.url().includes("/rpc/import_statement"));
  await page.getByRole("button", { name: /Записать платежи/ }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByText("Записано платежей: 1")).toBeVisible();

  await page.goto("/statement/payments");
  await page.reload();
  await expect(page.getByRole("link", { name: receipt })).toBeVisible();
});

test("при сбое записи человек видит ошибку и ничего не сохраняется", async ({ page }) => {
  const receipt = newReceipt();
  await login(page);
  await fillAndCheck(page, receipt);

  await page.route("**/rpc/import_statement", (route) => route.abort());
  await page.getByRole("button", { name: /Записать платежи/ }).click();
  await expect(page.getByText(/Запись не выполнена/)).toBeVisible();

  await page.unroute("**/rpc/import_statement");
  await page.goto("/statement/payments");
  await page.reload();
  await expect(page.getByRole("link", { name: receipt })).toHaveCount(0);
});
