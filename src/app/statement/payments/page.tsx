"use client";

// Платежи: итог дня, список и фильтр по статусам (docs/spec-key-feature.md, разделы 5.5 и 7.4)
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { AuthGate } from "@/components/AuthGate";
import { Nav } from "@/components/Nav";
import { flags } from "@/lib/flags";
import { paymentsToCsv } from "@/lib/exportCsv";
import {
  DayTotal, STATUS_TEXT, StatusTag, loadOwnPayments, num, ruDate,
  type Payment, type PaymentStatus,
} from "@/components/payments";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const FILTERS: (PaymentStatus | "all")[] = ["all", "review", "accepted", "rejected"];

function Payments({ session }: { session: Session }) {
  const router = useRouter();
  const param = useSearchParams().get("status");
  const filter = FILTERS.find((f) => f === param) ?? "all";
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosenDay, setChosenDay] = useState("");

  const load = useCallback(() => {
    loadOwnPayments(session.user.id).then(
      (list) => { setPayments(list); setFailed(false); },
      () => setFailed(true),
    );
  }, [session.user.id]);

  useEffect(() => { load(); }, [load]);

  if (failed) {
    return (
      <Card className="ring-destructive">
        <CardHeader><CardTitle>Платежи не загрузились</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p>Проверьте сеть и повторите.</p>
          <Button onClick={() => { setFailed(false); load(); }}>Повторить</Button>
        </CardContent>
      </Card>
    );
  }
  if (!payments) return <p className="text-sm text-muted-foreground">Загружаем платежи…</p>;
  if (!payments.length) {
    return (
      <Card>
        <CardHeader><CardTitle>Платежей пока нет</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p>Вставьте вечернюю выписку, и здесь появятся ваши платежи.</p>
          <Link href="/statement" className={buttonVariants()}>Вставить выписку</Link>
        </CardContent>
      </Card>
    );
  }

  const days = [...new Set(payments.map((p) => p.paid_on))].sort().reverse();
  const day = days.includes(chosenDay) ? chosenDay : days[0];
  const list = payments.filter((p) => filter === "all" || p.status === filter);
  const downloadCsv = () => {
    const url = URL.createObjectURL(new Blob([paymentsToCsv(list)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `platezhi-${filter}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };
  const show = (f: PaymentStatus | "all") =>
    router.replace(f === "all" ? "/statement/payments" : `/statement/payments?status=${f}`, { scroll: false });

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 font-semibold">
            Итог за
            <select value={day} onChange={(e) => setChosenDay(e.target.value)}
              className="rounded-lg border border-input bg-background px-2 py-1 font-normal">
              {days.map((d) => <option key={d} value={d}>{ruDate(d)}</option>)}
            </select>
          </label>
          <DayTotal payments={payments} day={day} />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <Button key={f} size="sm" variant={filter === f ? "default" : "outline"}
                aria-pressed={filter === f} onClick={() => show(f)}>
                {f === "all" ? "Все" : STATUS_TEXT[f]}: {payments.filter((p) => f === "all" || p.status === f).length}
              </Button>
            ))}
            {flags.exportCsv && list.length > 0 && (
              <Button size="sm" variant="outline" className="ml-auto" onClick={downloadCsv}>Скачать CSV</Button>
            )}
          </div>
          {list.length === 0 ? (
            <>
              <p>В этом статусе платежей нет.</p>
              <Button variant="outline" onClick={() => show("all")}>Показать все</Button>
            </>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Номер</TableHead><TableHead>Дата</TableHead><TableHead>Дилер</TableHead>
                  <TableHead>Заказ</TableHead><TableHead className="text-right">Тенге</TableHead>
                  <TableHead className="text-right">USD</TableHead><TableHead>Статус</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link href={`/statement/payments/${p.id}`} className="underline underline-offset-4">{p.receipt_no}</Link>
                    </TableCell>
                    <TableCell>{ruDate(p.paid_on)}</TableCell>
                    <TableCell>{p.dealer_raw}</TableCell>
                    <TableCell>{p.order_raw}</TableCell>
                    <TableCell className="text-right">{num(Number(p.amount_kzt))}</TableCell>
                    <TableCell className="text-right">{num(Number(p.amount_usd))}</TableCell>
                    <TableCell>
                      <StatusTag status={p.status} />
                      {p.status === "review" && p.review_reason && (
                        <div className="text-xs whitespace-normal text-muted-foreground">{p.review_reason}</div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <AuthGate>
      {(session) => (
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-12">
          <h1 className="mb-4 text-2xl font-semibold tracking-tight">Платежи</h1>
          <Nav />
          <Suspense fallback={<p className="text-sm text-muted-foreground">Загружаем платежи…</p>}>
            <Payments key={session.user.id} session={session} />
          </Suspense>
        </main>
      )}
    </AuthGate>
  );
}
