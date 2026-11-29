"use client";

// Общие части экранов выписки и платежей
import { supabase } from "@/lib/supabase";
import { Badge } from "@/components/ui/badge";

export type PaymentStatus = "review" | "accepted" | "rejected";
export type Payment = {
  id: string; receipt_no: string; paid_on: string; dealer_raw: string; order_raw: string;
  amount_kzt: number; amount_usd: number; status: PaymentStatus; review_reason: string | null;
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
      .select("id, receipt_no, paid_on, dealer_raw, order_raw, amount_kzt, amount_usd, status, review_reason")
      .eq("owner_id", userId)
      .order("paid_on", { ascending: false }).order("receipt_no")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data as Payment[]));
    if (data.length < 1000) return all;
  }
}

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
