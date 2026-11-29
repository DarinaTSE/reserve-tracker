"use client";

// Счёт: следующий шаг, подтверждение суммы, вид поставки и платежи (docs/spec-key-feature.md, разделы 5.4 и 7.3)
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { nextStep, type Supply } from "@/lib/statement";
import { AuthGate } from "@/components/AuthGate";
import { Nav } from "@/components/Nav";
import {
  loadOwnInvoices, loadOwnPayments, num, percent, ruDate, sumUsd,
  type Invoice, type Payment,
} from "@/components/payments";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const SUPPLY: Record<Supply, string> = {
  kz: "Склад КЗ", rf: "Склад РФ", both: "Склад КЗ и РФ", cn_order: "Заказ: завод КНР", rf_order: "Заказ: завод РФ",
};

type Confirmation = { paid_usd: number; invoice_amount_usd: number };
type Data = { invoice: Invoice | null; payments: Payment[]; confirmations: Confirmation[] };

function Content({ session }: { session: Session }) {
  const { id } = useParams<{ id: string }>();
  const uid = session.user.id;
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const [invoices, payments] = await Promise.all([loadOwnInvoices(uid), loadOwnPayments(uid)]);
      const invoice = invoices.find((i) => i.id === id) ?? null;
      let confirmations: Confirmation[] = [];
      if (invoice) {
        const { data: rows, error } = await supabase.from("amount_confirmations")
          .select("paid_usd, invoice_amount_usd").eq("owner_id", uid).eq("invoice_id", invoice.id);
        if (error) throw new Error(error.message);
        confirmations = rows;
      }
      setData({ invoice, confirmations, payments: payments.filter((p) => p.status === "accepted" && p.invoice_id === id) });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [id, uid]);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function run(action: () => PromiseLike<{ error: { code?: string } | null }>) {
    setBusy(true);
    setMsg("");
    const { error } = await action();
    // 23505: такое подтверждение уже есть (другая вкладка)
    if (error && error.code !== "23505") setMsg("Не удалось сохранить. Проверьте сеть и вход, затем повторите.");
    await load();
    setBusy(false);
  }

  const back = <Link href="/" className={buttonVariants({ variant: "outline" })}>Ко всем счетам</Link>;

  if (failed) {
    return (
      <Card className="ring-destructive">
        <CardHeader><CardTitle>Счёт не загрузился</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p>Проверьте сеть и повторите.</p>
          <div className="flex flex-wrap gap-2"><Button onClick={() => { setFailed(false); load(); }}>Повторить</Button>{back}</div>
        </CardContent>
      </Card>
    );
  }
  if (!data) return <p className="text-sm text-muted-foreground">Загружаем счёт…</p>;
  const { invoice, payments, confirmations } = data;
  if (!invoice) {
    return (
      <Card>
        <CardHeader><CardTitle>Счёт не найден</CardTitle></CardHeader>
        <CardContent>{back}</CardContent>
      </Card>
    );
  }

  const amount = Number(invoice.amount_usd);
  const paid = sumUsd(payments);
  const kzt = payments.reduce((s, p) => s + Math.round(Number(p.amount_kzt) * 100), 0) / 100;
  const confirmed = confirmations.some((c) => Number(c.paid_usd) === paid && Number(c.invoice_amount_usd) === amount);
  const inv = { amountUsd: amount, supply: invoice.supply_type };
  const next = nextStep(inv, paid, confirmed);
  const nonStandard = nextStep(inv, paid, false).needsConfirm;
  const warn = next.needsConfirm
    || ["Переплата: проверить вручную", "Укажите вид поставки", "Требуется согласование / уточнение"].includes(next.step);
  const tone = warn ? "bg-amber-100 dark:bg-amber-950" : next.paid ? "bg-green-100 dark:bg-green-950" : "bg-muted";
  const key = { invoice_id: invoice.id, paid_usd: paid, invoice_amount_usd: amount };

  return (
    <Card>
      <CardHeader><CardTitle>Счёт {invoice.invoice_no}, {invoice.dealer_name}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className={`space-y-2 rounded-lg p-3 ${tone}`}>
          <div className="text-sm">Следующий шаг</div>
          <div className="text-xl font-semibold text-balance">{next.step}</div>
          {next.needsConfirm && (
            <>
              <p>Доля не равна 30, 50 или 100%: оплачено {percent(paid, amount)}.</p>
              <Button disabled={busy}
                onClick={() => run(() => supabase.from("amount_confirmations").insert(key))}>Подтвердить сумму</Button>
            </>
          )}
          {confirmed && nonStandard && (
            <>
              <p>Сумма подтверждена вами. После нового платежа подтверждение сбросится.</p>
              <Button variant="outline" disabled={busy}
                onClick={() => run(() => supabase.from("amount_confirmations").delete().match(key))}>Отменить подтверждение</Button>
            </>
          )}
        </div>
        {msg && <p className="font-semibold text-destructive" role="alert">{msg}</p>}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Сумма</dt><dd>{num(amount)} USD</dd>
          <dt className="text-muted-foreground">Оплачено</dt><dd>{num(paid)} USD ({percent(paid, amount)})</dd>
          <dt className="text-muted-foreground">Резерв до</dt>
          <dd>{ruDate(invoice.expires_on)}{next.paid ? ", оплачен: не входит в «Горят»" : ""}</dd>
        </dl>
        <label className="flex flex-wrap items-center gap-2">
          Вид поставки
          <select value={invoice.supply_type ?? ""} disabled={busy}
            className="rounded-lg border border-input bg-background px-2 py-1"
            onChange={(e) => {
              const supply_type = e.target.value || null;
              run(() => supabase.from("invoices").update({ supply_type }).eq("id", invoice.id));
            }}>
            <option value="">Не указан</option>
            {Object.entries(SUPPLY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <h2 className="font-semibold">Платежи по счёту: {payments.length}</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Номер поступления</TableHead><TableHead>Дата</TableHead>
              <TableHead className="text-right">Тенге</TableHead><TableHead className="text-right">Курс</TableHead>
              <TableHead className="text-right">USD</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {payments.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Link href={`/statement/payments/${p.id}`} className="underline underline-offset-4">{p.receipt_no}</Link>
                </TableCell>
                <TableCell>{ruDate(p.paid_on)}</TableCell>
                <TableCell className="text-right">{num(Number(p.amount_kzt))}</TableCell>
                <TableCell className="text-right">{num(Number(p.rate))}</TableCell>
                <TableCell className="text-right">{num(Number(p.amount_usd))}</TableCell>
              </TableRow>
            ))}
            <TableRow className="font-semibold">
              <TableCell colSpan={2}>Итого</TableCell>
              <TableCell className="text-right">{num(kzt)}</TableCell>
              <TableCell />
              <TableCell className="text-right">{num(paid)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <p>
          <b>Итоговая доля оплаты: {percent(paid, amount)}</b>{" "}
          <span className="text-muted-foreground">({num(paid)} из {num(amount)} USD)</span>
        </p>
        {payments.length === 0 && <p className="text-sm text-muted-foreground">Учтённых платежей пока нет.</p>}
        <div>{back}</div>
      </CardContent>
    </Card>
  );
}

export default function Page() {
  return (
    <AuthGate>
      {(session) => (
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-12">
          <h1 className="mb-4 text-2xl font-semibold tracking-tight">Счёт</h1>
          <Nav />
          <Suspense fallback={<p>Загрузка…</p>}><Content key={session.user.id} session={session} /></Suspense>
        </main>
      )}
    </AuthGate>
  );
}
