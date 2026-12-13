// Сквозные тесты в настоящем браузере (Edge). Адрес берётся из E2E_BASE_URL, по умолчанию превью недели 8.
// Ключ обхода защиты Vercel и тестовый пользователь читаются из .env.loadtest (файл не попадает в git).
import { defineConfig } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";

if (existsSync(".env.loadtest")) {
  for (const line of readFileSync(".env.loadtest", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? process.env.PREVIEW_URL,
    channel: "msedge",
    screenshot: "only-on-failure",
  },
});
