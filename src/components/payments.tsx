"use client";

// Общие части экранов выписки и платежей
import { supabase } from "@/lib/supabase";
import type { Supply } from "@/lib/statement";
import { Badge } from "@/components/ui/badge";

export type PaymentStatus = "review" | "accepted" | "rejected";
export type Payment = {
  id: string; receipt_no: string; paid_on: string; dealer_raw: string; order_raw: string;
  amount_kzt: number; amount_usd: number; status: PaymentStatus; review_reason: string | null;
  rate: number; invoice_id: string | null;
};
export type Invoice = {
  id: string; dealer_name: string; invoice_no: string; amount_usd: number; expires_on: string; supply_type: Supply | null;
};

export const STATUS_TEXT: Record<PaymentStatus, string> = {
  review: "На проверке", accepted: "Учтён", rejected: "Отклонён",
};

export const num = (n: number) => n.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
export const ruDate = (iso: string) => iso.split("-").reverse().join(".");

export function StatusTag({ status }: { status: PaymentStatus }) {
  const variant = status === "accepted" ? "default" : status === "review" ? "secondary" : "destructive";
  return <Badge variant={variant}>{STATUS_TEXT[status]}</Badge>;
}

// Только свои платежи: админ по правилам базы читает и чужие, поэтому фильтр по владельцу обязателен
export async function loadOwnPayments(userId: string): Promise<Payment[]> {
  const all: Payment[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("payments")
      .select("id, receipt_no, paid_on, dealer_raw, order_raw, amount_kzt, amount_usd, status, review_reason, rate, invoice_id")
      .eq("owner_id", userId)
      .order("paid_on", { ascending: false }).order("receipt_no")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data as Payment[]));
    if (data.length < 1000) return all;
  }
}

export async function loadOwnInvoices(userId: string): Promise<Invoice[]> {
  const all: Invoice[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("invoices")
      .select("id, dealer_name, invoice_no, amount_usd, expires_on, supply_type")
      .eq("owner_id", userId).order("invoice_no").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data as Invoice[]));
    if (data.length < 1000) return all;
  }
}

// Суммы складываются в центах
export const sumUsd = (list: { amount_usd: number }[]) =>
  list.reduce((s, p) => s + Math.round(Number(p.amount_usd) * 100), 0) / 100;

export const percent = (paid: number, amount: number) =>
  Number(amount) > 0 ? `${num(Math.round((paid / Number(amount)) * 1000) / 10)}%` : "нет суммы счёта";

// Итог дня (раздел 5.5): «Учтён» и «На проверке», без отклонённых
export function DayTotal({ payments, day }: { payments: Payment[]; day: string }) {
  const list = payments.filter((p) => p.paid_on === day && p.status !== "rejected");
  const sum = (key: "amount_kzt" | "amount_usd") =>
    list.reduce((s, p) => s + Math.round(Number(p[key]) * 100), 0) / 100;
  return (
    <div>
      <p className="text-xl font-semibold tabular-nums">
        {num(sum("amount_kzt"))} тг &nbsp;|&nbsp; {num(sum("amount_usd"))} USD
      </p>
      <p className="text-sm text-muted-foreground">
        Платежей: {list.length}, включая «На проверке», без отклонённых.
      </p>
    </div>
  );
}
