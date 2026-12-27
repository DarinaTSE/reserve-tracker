import type { Payment, PaymentStatus } from "../components/payments";

const STATUS_RU: Record<PaymentStatus, string> = { review: "На проверке", accepted: "Учтён", rejected: "Отклонён" };

// Ячейка, которая начинается с = + - @, в Excel станет формулой: ставим перед ней апостроф
const cell = (v: string | number) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// CSV для русского Excel: разделитель «;», в начале BOM, чтобы кириллица открылась без кракозябр
export function paymentsToCsv(payments: Payment[]): string {
  const head = ["Номер", "Дата", "Дилер", "Заказ", "Тенге", "USD", "Статус"];
  const rows = payments.map((p) => [
    p.receipt_no, p.paid_on, p.dealer_raw, p.order_raw, p.amount_kzt, p.amount_usd, STATUS_RU[p.status],
  ]);
  return "\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}
