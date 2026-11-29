// Разбор вечерней выписки и расчёты (docs/spec-key-feature.md, разделы 5.1–5.4). Только чистые функции.
import { splitCsv } from "./csv";

export type Supply = "kz" | "rf" | "both" | "cn_order" | "rf_order";
export type Row = { line: number; receiptNo: string; paidOn: string; dealer: string; order: string; kzt: number };
export type RowError = { line: number; reason: string; source: string };
export type InvoiceRef = { id: string; dealer_name: string; invoice_no: string };
export type ExistingPayment = {
  receipt_no: string; paid_on: string; dealer_raw: string; order_raw: string; amount_kzt: number | string;
};
export type NewPayment = Row & { status: "accepted" | "review"; invoiceId: string | null; reason: string | null };

const HEADER = ["номер поступления", "дата", "дилер", "номер заказа", "сумма kzt"];
const NO_ROWS = "Нет строк с платежами. Первая строка должна быть заголовком.";

function isoDate(s: string): string | null {
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

// Сумма в тенге: пробелы между разрядами и до двух знаков после запятой или точки
function money(s: string): number | null {
  const t = s.replace(/\s/g, "");
  if (!/^\d{1,12}([.,]\d{1,2})?$/.test(t)) return null;
  const n = Number(t.replace(",", "."));
  return n > 0 ? n : null;
}

export function parseStatement(text: string): { rows: Row[]; errors: RowError[] } {
  // номер строки считается по вставленному тексту, включая пустые строки
  const lines = text.replace(/^﻿/, "").split(/\r?\n|\r/)
    .map((source, i) => ({ source, line: i + 1 }))
    .filter((l) => l.source.trim() !== "");
  const noRows = { rows: [], errors: [{ line: 0, reason: NO_ROWS, source: "" }] };
  const [head, ...body] = lines;
  if (!head) return noRows;

  const delim = head.source.includes(";") ? ";" : ",";
  const cells = (s: string) => (splitCsv(s, delim)[0] ?? []).map((c) => c.trim());
  const names = cells(head.source).map((c) => c.toLowerCase());
  if (HEADER.some((h, i) => names[i] !== h) || names.slice(5).some(Boolean)) {
    return { rows: [], errors: [{ line: head.line, source: head.source,
      reason: "нужен заголовок «Номер поступления; Дата; Дилер; Номер заказа; Сумма KZT»" }] };
  }
  if (body.length === 0) return noRows;

  const rows: Row[] = [];
  const errors: RowError[] = [];
  const seen = new Map<string, number>();
  for (const { source, line } of body) {
    const all = cells(source);
    const [receiptNo = "", date = "", dealer = "", order = "", sum = ""] = all;
    const bad: string[] = [];
    const paidOn = isoDate(date);
    const kzt = money(sum);
    if (all.slice(5).some(Boolean)) {
      bad.push("лишние значения: должно быть пять колонок");
    } else {
      if (!receiptNo) bad.push("нет номера поступления");
      else if (seen.has(receiptNo)) bad.push(`номер уже есть в строке ${seen.get(receiptNo)}`);
      if (!paidOn) bad.push(date ? `неверная дата «${date}»` : "нет даты");
      if (!dealer) bad.push("нет дилера");
      if (!/\d/.test(order)) bad.push("нет номера заказа");
      if (kzt === null) bad.push(sum ? `неверная сумма «${sum}»` : "нет суммы");
    }
    if (receiptNo && !seen.has(receiptNo)) seen.set(receiptNo, line);
    if (bad.length) errors.push({ line, reason: bad.join(", "), source });
    else rows.push({ line, receiptNo, paidOn: paidOn!, dealer, order, kzt: kzt! });
  }
  // ошибка хотя бы в одной строке — не записывается ничего
  return errors.length ? { rows: [], errors } : { rows, errors };
}

// Название без учёта регистра, лишних пробелов, кавычек и «ТОО»
const normName = (s: string) =>
  s.toLowerCase().replace(/[«»"'“”„]/g, " ").split(/\s+/).filter((w) => w && w !== "тоо").join(" ");

// Номер по цифрам без начальных нулей
const normNo = (s: string) => s.replace(/\D/g, "").replace(/^0+(?=\d)/, "");

export function classifyRows(rows: Row[], invoices: InvoiceRef[], existing: ExistingPayment[]) {
  const add: NewPayment[] = [];
  const repeats: Row[] = [];
  const differs: Row[] = [];
  let foreign = 0;
  const old = new Map(existing.map((p) => [p.receipt_no, p]));

  for (const r of rows) {
    const p = old.get(r.receiptNo);
    if (p) {
      const same = p.paid_on === r.paidOn && Number(p.amount_kzt) === r.kzt
        && normName(p.dealer_raw) === normName(r.dealer) && normNo(p.order_raw) === normNo(r.order);
      (same ? repeats : differs).push(r);
      continue;
    }
    const mine = invoices.filter((i) => normName(i.dealer_name) === normName(r.dealer));
    const exact = mine.filter((i) => normNo(i.invoice_no) === normNo(r.order));
    if (exact.length === 1) {
      add.push({ ...r, status: "accepted", invoiceId: exact[0].id, reason: null });
      continue;
    }
    let reason: string;
    if (exact.length > 1) reason = `Подходят два счёта: ${exact.map((i) => i.invoice_no).join(" и ")}`;
    else if (mine.length) reason = "Нет счёта с таким номером у этого дилера";
    else if (invoices.some((i) => normNo(i.invoice_no) === normNo(r.order))) reason = "Дилер не найден, хотя счёт с таким номером есть";
    else { foreign++; continue; }
    add.push({ ...r, status: "review", invoiceId: null, reason });
  }
  return { add, repeats, differs, foreign };
}

// USD = KZT / курс, половина цента вверх, как round() в базе (считаем в целых числах)
export function toUsd(kzt: number, rate: number): number {
  const tiyn = BigInt(Math.round(kzt * 100));
  const rateE4 = BigInt(Math.round(rate * 10000));
  const two = BigInt(2);
  return Number((two * tiyn * BigInt(10000) + rateE4) / (two * rateE4)) / 100;
}

const STEPS: Record<Supply, [low: string, mid: string, full: string]> = {
  kz: ["Резерв", "Предоплата", "Нужен шаблон КЗ (самовывоз)"],
  rf: ["Резерв", "Предоплата", "Нужен шаблон РФ (через ТК)"],
  both: ["Резерв", "Предоплата", "Нужны два шаблона: КЗ и РФ"],
  cn_order: ["Требуется согласование / уточнение", "Предоплата: разместить заказ на заводе КНР",
    "Проверить, размещён ли заказ; после поступления на склад КЗ нужен шаблон КЗ"],
  rf_order: ["Требуется согласование / уточнение", "Предоплата: разместить заказ на заводе РФ",
    "Проверить, размещён ли заказ; после готовности нужен шаблон РФ (через ТК)"],
};

const STANDARD = [[29, 31], [49, 51], [99, 101]];

export function nextStep(
  inv: { amountUsd: number; supply: Supply | null }, paidUsd: number, confirmed: boolean,
): { share: number; step: string; needsConfirm: boolean; paid: boolean } {
  // в центах, чтобы 29 из 100 не превращалось в 28,999999
  const paidC = Math.round(paidUsd * 100);
  const share = paidC > 0 ? (paidC * 100) / Math.round(inv.amountUsd * 100) : 0;
  const standard = STANDARD.some(([a, b]) => share >= a && share <= b);
  const needsConfirm = paidC > 0 && !standard && !confirmed;
  let step: string;
  if (paidC <= 0) step = "Оплаты нет";
  else if (needsConfirm) step = "Подтвердить сумму";
  else if (share > 101) step = "Переплата: проверить вручную";
  else if (!inv.supply) step = "Укажите вид поставки";
  else step = STEPS[inv.supply][share >= 99 ? 2 : share >= 29 ? 1 : 0];
  return { share, step, needsConfirm, paid: share >= 99 };
}
