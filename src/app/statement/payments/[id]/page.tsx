"use client";

// Платёж: причина проверки, привязка, отклонение и возврат (docs/spec-key-feature.md, разделы 5.6 и 7.1)
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { AuthGate } from "@/components/AuthGate";
import { Nav } from "@/components/Nav";
import {
  StatusTag, loadOwnInvoices, loadOwnPayments, num, percent, ruDate, sumUsd,
  type Invoice, type Payment, type PaymentStatus,
} from "@/components/payments";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Data = { payments: Payment[]; invoices: Invoice[] };

function Content({ session }: { session: Session }) {
  const { id } = useParams<{ id: string }>();
  const uid = session.user.id;
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // только свои записи: чужой или несуществующий адрес выглядит одинаково
  const load = useCallback(
    () => Promise.all([loadOwnPayments(uid), loadOwnInvoices(uid)]).then(
      ([payments, invoices]) => { setData({ payments, invoices }); setFailed(false); },
      () => setFailed(true),
    ),
    [uid],
  );

  useEffect(() => { load(); }, [load]);

  async function change(p: Payment, patch: { status: PaymentStatus; invoice_id?: string }) {
    setBusy(true);
    setMsg("");
    const { data: rows, error } = await supabase.from("payments").update(patch)
      .eq("id", p.id).eq("status", p.status).select("id");
    if (error) setMsg("Не удалось изменить платёж. Проверьте сеть и вход, затем повторите.");
    else if (!rows.length) setMsg("Статус этого платежа уже изменён. Данные обновлены.");
    await load();
    setConfirming(false);
    setBusy(false);
  }

  // перед подтверждением доля считается по свежим данным
  async function openConfirm() {
    if (!pick) { setMsg("Выберите счёт."); return; }
    setBusy(true);
    setMsg("");
    await load();
    setConfirming(true);
    setBusy(false);
  }

  const back = <Link href="/statement/payments" className={buttonVariants({ variant: "outline" })}>Ко всем платежам</Link>;

  if (failed) {
    return (
      <Card className="ring-destructive">
        <CardHeader><CardTitle>Платёж не загрузился</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p>Проверьте сеть и повторите.</p>
          <div className="flex flex-wrap gap-2"><Button onClick={() => { setFailed(false); load(); }}>Повторить</Button>{back}</div>
        </CardContent>
      </Card>
    );
  }
  if (!data) return <p className="text-sm text-muted-foreground">Загружаем платёж…</p>;
  const p = data.payments.find((x) => x.id === id);
  if (!p) {
    return (
      <Card>
        <CardHeader><CardTitle>Платёж не найден</CardTitle></CardHeader>
        <CardContent>{back}</CardContent>
      </Card>
    );
  }

  const linked = data.invoices.find((i) => i.id === p.invoice_id);
  const chosen = data.invoices.find((i) => i.id === pick);
  const paid = chosen ? sumUsd(data.payments.filter((x) => x.status === "accepted" && x.invoice_id === chosen.id)) : 0;
  const after = Math.round((paid + Number(p.amount_usd)) * 100) / 100;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">Платёж {p.receipt_no} <StatusTag status={p.status} /></CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {p.status === "review" && p.review_reason && (
          <div className="rounded-lg bg-amber-100 p-3 dark:bg-amber-950">
            <div className="text-sm">Почему на проверке</div>
            <b>{p.review_reason}</b>
          </div>
        )}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Дата</dt><dd>{ruDate(p.paid_on)}</dd>
          <dt className="text-muted-foreground">Дилер в выписке</dt><dd>{p.dealer_raw}</dd>
          <dt className="text-muted-foreground">Заказ в выписке</dt><dd>{p.order_raw}</dd>
          <dt className="text-muted-foreground">Сумма</dt>
          <dd>{num(Number(p.amount_kzt))} тг по курсу {num(Number(p.rate))} = {num(Number(p.amount_usd))} USD</dd>
        </dl>
        {msg && <p className="font-semibold text-destructive" role="alert">{msg}</p>}

        {p.status === "accepted" && (
          <p>
            Привязан к счёту{" "}
            <Link href={`/invoices/${p.invoice_id}`} className="underline underline-offset-4">{linked?.invoice_no ?? "открыть"}</Link>.
            {" "}«Учтён» нельзя изменить или удалить.
          </p>
        )}

        {p.status === "rejected" && (
          <>
            <p className="text-sm text-muted-foreground">Не входит в оплату и итог дня.</p>
            <Button disabled={busy} onClick={() => change(p, { status: "review" })}>Вернуть на проверку</Button>
          </>
        )}

        {p.status === "review" && confirming && chosen && (
          <div className="space-y-3 rounded-lg border border-destructive p-3">
            <h2 className="font-semibold">Проверьте привязку</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border p-3">
                <h3 className="font-semibold">Платёж</h3>
                <p>{p.receipt_no}, {ruDate(p.paid_on)}</p>
                <p>{p.dealer_raw}, заказ {p.order_raw}</p>
                <p>{num(Number(p.amount_kzt))} тг<br />{num(Number(p.amount_usd))} USD по курсу {num(Number(p.rate))}</p>
              </div>
              <div className="rounded-lg border p-3">
                <h3 className="font-semibold">Выбранный счёт</h3>
                <p>{chosen.invoice_no}, {chosen.dealer_name}</p>
                <p>Сумма: {num(Number(chosen.amount_usd))} USD</p>
                <p>Уже оплачено: {num(paid)} USD ({percent(paid, chosen.amount_usd)})</p>
              </div>
            </div>
            <div className="rounded-lg bg-amber-100 p-3 dark:bg-amber-950">
              <div className="text-sm">Доля оплаты после привязки</div>
              <div className="text-xl font-semibold">{percent(after, chosen.amount_usd)}</div>
              <div>{num(after)} из {num(Number(chosen.amount_usd))} USD</div>
            </div>
            <p className="font-semibold text-destructive">Отменить привязку будет нельзя.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => change(p, { status: "accepted", invoice_id: chosen.id })}>Привязать и учесть</Button>
              <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Назад</Button>
            </div>
          </div>
        )}

        {p.status === "review" && !confirming && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="pick">Счёт</label>
              <select id="pick" value={pick} onChange={(e) => { setPick(e.target.value); setMsg(""); }}
                className="max-w-full rounded-lg border border-input bg-background px-2 py-1">
                <option value="">Выберите счёт</option>
                {data.invoices.map((i) => (
                  <option key={i.id} value={i.id}>{i.invoice_no} · {i.dealer_name} · {num(Number(i.amount_usd))} USD</option>
                ))}
              </select>
              <Button disabled={busy} onClick={openConfirm}>Привязать к счёту</Button>
            </div>
            <Button variant="outline" disabled={busy} onClick={() => change(p, { status: "rejected" })}>Отклонить платёж</Button>
          </>
        )}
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
          <h1 className="mb-4 text-2xl font-semibold tracking-tight">Платёж</h1>
          <Nav />
          <Suspense fallback={<p>Загрузка…</p>}><Content key={session.user.id} session={session} /></Suspense>
        </main>
      )}
    </AuthGate>
  );
}
