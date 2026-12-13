// Нагрузочный тест (задание 30): N одновременных пользователей проходят главный сценарий.
// Адрес страницы: ТОЛЬКО превью (PREVIEW_URL из .env.loadtest), не рабочий сайт. База: тестовый проект Supabase.
// Запуск: node scripts/loadtest.mjs 50 [паузаМеждуВходамиМс]
import { readFileSync, writeFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".env.loadtest", "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m[1], m[2]]),
);
const N = Number(process.argv[2] ?? 50);
const PRELOGIN = process.argv[4] === "prelogin"; // входы заранее с паузой 11 с (под лимит), потом N одновременно без входа
const pre = [];
const SPREAD = Number(process.argv[3] ?? 0);
const PAGE = env.PREVIEW_URL, API = env.SUPABASE_URL, KEY = env.SUPABASE_KEY;
if (!PAGE.includes("preview")) throw new Error("Нагрузка разрешена только на превью-адрес");

const steps = ["вход", "страница", "чтение счетов", "запись платежа", "список после записи"];
const stat = Object.fromEntries(steps.map((s) => [s, { ms: [], codes: {}, fail: 0 }]));
const errors = {};

async function timed(step, fn) {
  const t = performance.now();
  let code = "сеть";
  try {
    const r = await fn();
    code = r.status;
    stat[step].codes[code] = (stat[step].codes[code] ?? 0) + 1;
    stat[step].ms.push(performance.now() - t);
    if (!r.ok) { stat[step].fail++; errors[`${step} ${code}`] = (errors[`${step} ${code}`] ?? 0) + 1; return { ok: false, r }; }
    return { ok: true, r };
  } catch (e) {
    stat[step].codes[code] = (stat[step].codes[code] ?? 0) + 1;
    stat[step].fail++;
    errors[`${step} ${e.cause?.code ?? e.message}`] = (errors[`${step} ${e.cause?.code ?? e.message}`] ?? 0) + 1;
    return { ok: false };
  }
}

async function user(i) {
  if (SPREAD) await new Promise((r) => setTimeout(r, i * SPREAD));
  const email = `loadtest${String(i + 1).padStart(2, "0")}@example.test`;
  const login = PRELOGIN ? { ok: true, r: pre[i] } : await timed("вход", () => fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: env.TEST_USER_PASSWORD }),
  }));
  if (!login.ok) return false;
  const { access_token, user: u } = await login.r.clone().json();
  const H = { apikey: KEY, Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" };
  await timed("страница", () => fetch(`${PAGE}/statement`, { headers: { "x-vercel-protection-bypass": env.VERCEL_BYPASS } }));
  const inv = await timed("чтение счетов", () => fetch(`${API}/rest/v1/invoices?select=id,dealer_name,invoice_no&owner_id=eq.${u.id}`, { headers: H }));
  if (!inv.ok) return false;
  const invoiceId = (await inv.r.json())[0]?.id;
  const receipt = `К30009${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(i).padStart(2, "0")}`;
  const w = await timed("запись платежа", () => fetch(`${API}/rest/v1/rpc/import_statement`, {
    method: "POST", headers: H,
    body: JSON.stringify({
      p_rows: [{ receipt_no: receipt, paid_on: "2026-12-01", dealer: "ТОО Тест Альфа", order: "2001", amount_kzt: 5000000, status: "accepted", invoice_id: invoiceId, reason: null }],
      p_rates: { "2026-12-01": 500 }, p_repeats: 0, p_foreign: 0,
    }),
  }));
  if (!w.ok) return false;
  const list = await timed("список после записи", () => fetch(`${API}/rest/v1/payments?select=receipt_no&receipt_no=eq.${receipt}`, { headers: H }));
  if (!list.ok) return false;
  return (await list.r.json()).length === 1; // платёж правда сохранён
}

const q = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : 0);
if (PRELOGIN) {
  for (let i = 0; i < N; i++) {
    const email = `loadtest${String(i + 1).padStart(2, "0")}@example.test`;
    const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: env.TEST_USER_PASSWORD }) });
    pre.push(r);
    if (!r.ok) console.error("prelogin", i, r.status);
    await new Promise((x) => setTimeout(x, 11000));
  }
}
const t0 = performance.now();
const results = await Promise.all(Array.from({ length: N }, (_, i) => user(i).catch(() => false)));
const total = (performance.now() - t0) / 1000;
const okUsers = results.filter(Boolean).length;
const rows = steps.map((s) => ({
  шаг: s, запросов: stat[s].ms.length, ошибок: stat[s].fail, коды: stat[s].codes,
  p50_мс: Math.round(q(stat[s].ms, 0.5)), p95_мс: Math.round(q(stat[s].ms, 0.95)), макс_мс: Math.round(Math.max(0, ...stat[s].ms)),
}));
const out = { дата: new Date().toISOString(), пользователей: N, паузаМеждуВходамиМс: SPREAD, прошлиВесьСценарий: okUsers, секундВсего: Number(total.toFixed(1)), шаги: rows, ошибки: errors };
console.log(JSON.stringify(out, null, 1));
writeFileSync(`docs/loadtest-${N}-${SPREAD}${PRELOGIN ? "-prelogin" : ""}.json`, JSON.stringify(out, null, 1));
