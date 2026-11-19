// Правило импорта: импорт заполняет ТОЛЬКО пустые поля и никогда не перезаписывает заполненные.

export type InvoiceFields = {
  dealer_name: string;
  invoice_no: string;
  amount_usd: number | null;
  expires_on: string | null;
  extensions: number | null;
  comment: string | null;
  shipment_status: string | null;
};

// Поля, которые импорт вправе дополнить (ключевые dealer_name и invoice_no не меняются никогда)
export const MERGEABLE = ["amount_usd", "expires_on", "extensions", "comment", "shipment_status"] as const;
export type MergeableKey = (typeof MERGEABLE)[number];

export function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
}

export function mergeImport(
  existing: InvoiceFields,
  incoming: Partial<InvoiceFields>,
): { merged: InvoiceFields; changed: MergeableKey[] } {
  const merged: InvoiceFields = { ...existing };
  const changed: MergeableKey[] = [];
  for (const key of MERGEABLE) {
    if (isEmpty(existing[key]) && !isEmpty(incoming[key])) {
      (merged as Record<string, unknown>)[key] = incoming[key];
      changed.push(key);
    }
  }
  return { merged, changed };
}

const ALIASES: Record<string, keyof InvoiceFields> = {
  "дилер": "dealer_name", dealer: "dealer_name", dealer_name: "dealer_name",
  "счёт": "invoice_no", "счет": "invoice_no", "номер счёта": "invoice_no", "номер счета": "invoice_no",
  invoice: "invoice_no", invoice_no: "invoice_no",
  "сумма": "amount_usd", "сумма, $": "amount_usd", "сумма usd": "amount_usd", amount: "amount_usd", amount_usd: "amount_usd",
  "резерв до": "expires_on", "срок": "expires_on", "срок резерва": "expires_on", expires_on: "expires_on",
  "продлений": "extensions", "продл.": "extensions", extensions: "extensions",
  "комментарий": "comment", comment: "comment",
  "статус отгрузки": "shipment_status", shipment_status: "shipment_status",
};

function normDate(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

// Превращает строку CSV в поля счёта; ошибки не бросает, а возвращает списком
export function rowToInvoice(raw: Record<string, string>): { fields: Partial<InvoiceFields>; errors: string[] } {
  const fields: Partial<InvoiceFields> = {};
  const errors: string[] = [];
  for (const [header, value] of Object.entries(raw)) {
    const key = ALIASES[header.trim().toLowerCase()];
    if (!key || value.trim() === "") continue;
    const v = value.trim();
    if (key === "amount_usd") {
      const n = Number(v.replace(/\s/g, "").replace(",", "."));
      if (Number.isNaN(n) || n < 0) errors.push(`сумма «${v}»`); else fields.amount_usd = n;
    } else if (key === "expires_on") {
      const d = normDate(v);
      if (!d) errors.push(`дата «${v}»`); else fields.expires_on = d;
    } else if (key === "extensions") {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 3) errors.push(`продлений «${v}»`); else fields.extensions = n;
    } else {
      (fields as Record<string, unknown>)[key] = v;
    }
  }
  return { fields, errors };
}
