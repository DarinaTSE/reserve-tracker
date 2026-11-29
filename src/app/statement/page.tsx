"use client";

// Вставка выписки (docs/spec-key-feature.md, разделы 5.1–5.3 и 7.2)
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  classifyRows, parseStatement, toUsd,
  type ExistingPayment, type InvoiceRef, type Row, type RowError,
} from "@/lib/statement";
import { AuthGate } from "@/components/AuthGate";
import { Nav } from "@/components/Nav";
import { DayTotal, StatusTag, loadOwnPayments, num, ruDate, type Payment } from "@/components/payments";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const HEAD = "Номер поступления;Дата;Дилер;Номер заказа;Сумма KZT";
const SAMPLE = `${HEAD}
К3000900001;29.11.2026;ТОО Альфа Трейд;1024;5000000
К3000900002;29.11.2026;ТОО Гамма Систем;1042;500000
К3000900003;29.11.2026;ТОО Дельта;001050;2000000
К3000900004;29.11.2026;ТОО Альфа Трейд;999;250000
К3000900005;29.11.2026;ALFA TRADE LLP;1055;1500000
К3000900006;29.11.2026;ТОО Омега;7777;900000
К3000900007;28.11.2026;ИП Бета;1031;996000
К3000900008;29.11.2026;ИП Бета;1070;750000`;
const BAD = `${HEAD}
К3000900001;29.11.2026;ТОО Альфа Трейд;1024;5000000
К3000900002;32.11.2026;ТОО Гамма Систем;1042;500000
;29.11.2026;ТОО Дельта;1050;2000000
К3000900004;29.11.2026;ТОО Альфа Трейд;999;`;

type Draft = ReturnType<typeof classifyRows>;
type Skipped = { repeats: number; foreign: number; differs: Row[] };
type Phase =
  | { name: "input" }
  | { name: "loading" }
  | { name: "error" }
  | { name: "nothing"; skipped: Skipped }
  | { name: "preview"; draft: Draft; saved: Record<string, number> }
  | { name: "done"; added: number; accepted: number | null; skipped: Skipped; day: string; payments: Payment[] | null };

// Курс: положительное число, до четырёх знаков после запятой
function parseRate(s: string): number | null {
  const t = s.trim().replace(",", ".");
  return /^\d{1,6}(\.\d{1,4})?$/.test(t) && Number(t) > 0 ? Number(t) : null;
}

const OFFLINE = "Не удалось связаться с сервисом. Проверьте сеть и вход, затем повторите. Текст сохранён.";

function SkippedText({ s }: { s: Skipped }) {
  return (
    <>
      <p>Повторы: <b>{s.repeats}</b>. Чужие, не сохраняются: <b>{s.foreign}</b>.</p>
      {s.differs.length > 0 && (
        <p className="font-semibold text-destructive">
          Расхождение: {s.differs.map((r) => r.receiptNo).join(", ")} уже записан с другими данными. Старая запись не изменена.
        </p>
      )}
    </>
  );
}

function ErrorList({ errors }: { errors: RowError[] }) {
  return (
    <ul className="space-y-2">
      {errors.map((e) => (
        <li key={e.line}>
          {e.line ? `Строка ${e.line}: ` : ""}{e.reason}{e.reason.endsWith(".") ? "" : "."}
          {e.source && (
            <code className="mt-1 block rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">{e.source}</code>
          )}
        </li>
      ))}
    </ul>
  );
}

function Statement({ session }: { session: Session }) {
  const uid = session.user.id;
  // текст переживает перезагрузку и повторный вход в этой вкладке
  const storeKey = `statement-text:${uid}`;
  const [text, setText] = useState(() => {
    try { return sessionStorage.getItem(storeKey) ?? ""; } catch { return ""; }
  });
  const [phase, setPhase] = useState<Phase>({ name: "input" });
  const [errors, setErrors] = useState<RowError[]>([]);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const request = useRef(0); // отменённая проверка не должна менять экран

  useEffect(() => {
    try { sessionStorage.setItem(storeKey, text); } catch { /* без хранилища текст живёт только на экране */ }
  }, [storeKey, text]);

  function toInput(clear = false) {
    request.current++;
    if (clear) { setText(""); setErrors([]); }
    setMsg("");
    setPhase({ name: "input" });
  }

  async function check(note = "") {
    if (!text.trim()) { setMsg("Вставьте строки или подставьте пример."); return; }
    const id = ++request.current;
    setMsg("");
    setPhase({ name: "loading" });
    const parsed = parseStatement(text);
    if (parsed.errors.length) { setErrors(parsed.errors); setPhase({ name: "error" }); return; }
    setErrors([]);
    try {
      const invoices: InvoiceRef[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("invoices").select("id, dealer_name, invoice_no")
          .eq("owner_id", uid).order("id").range(from, from + 999);
        if (error) throw new Error(error.message);
        invoices.push(...data);
        if (data.length < 1000) break;
      }
      const existing: ExistingPayment[] = await loadOwnPayments(uid);
      const draft = classifyRows(parsed.rows, invoices, existing);
      if (!draft.add.length) {
        if (id !== request.current) return;
        setPhase({ name: "nothing", skipped: { repeats: draft.repeats.length, foreign: draft.foreign, differs: draft.differs } });
        return;
      }
      const dates = [...new Set(draft.add.map((r) => r.paidOn))];
      const { data: fx, error } = await supabase.from("fx_rates").select("rate_date, rate")
        .eq("owner_id", uid).in("rate_date", dates);
      if (error) throw new Error(error.message);
      if (id !== request.current) return;
      const saved = Object.fromEntries(fx.map((f) => [f.rate_date as string, Number(f.rate)]));
      setChecked(false);
      setMsg(note);
      setPhase({ name: "preview", draft, saved });
    } catch {
      if (id !== request.current) return;
      setMsg(OFFLINE);
      setPhase({ name: "input" });
    }
  }

  async function write(draft: Draft, saved: Record<string, number>) {
    if (writing.current) return;
    const dates = [...new Set(draft.add.map((r) => r.paidOn))].sort();
    const used: Record<string, number> = {};
    for (const d of dates) {
      const rate = saved[d] ?? parseRate(rates[d] ?? "");
      if (!rate) { setMsg("Введите курс для каждой даты."); return; }
      used[d] = rate;
    }
    if (!checked) { setMsg("Отметьте, что курс и суммы в долларах проверены."); return; }
    writing.current = true;
    setBusy(true);
    setMsg("");
    try {
      const { data, error } = await supabase.rpc("import_statement", {
        p_rows: draft.add.map((r) => ({
          receipt_no: r.receiptNo, paid_on: r.paidOn, dealer: r.dealer, order: r.order,
          amount_kzt: r.kzt, status: r.status, invoice_id: r.invoiceId, reason: r.reason,
        })),
        p_rates: used,
        p_repeats: draft.repeats.length,
        p_foreign: draft.foreign,
      });
      if (error) {
        if (error.message.includes("rate_conflict")) {
          await check("На эту дату уже сохранён другой курс. Ничего не записано, проверьте суммы заново.");
        } else {
          setMsg("Запись не выполнена. Проверьте сеть и вход, затем повторите: повторная запись не создаст дублей. Текст сохранён.");
        }
        return;
      }
      const result = data as { added: number; repeats: number };
      const day = dates[dates.length - 1];
      const accepted = result.added === draft.add.length
        ? draft.add.filter((r) => r.status === "accepted").length : null;
      const payments = await loadOwnPayments(uid).catch(() => null);
      setText("");
      setRates({});
      setPhase({
        name: "done", added: result.added, accepted, day, payments,
        skipped: { repeats: result.repeats, foreign: draft.foreign, differs: draft.differs },
      });
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const errorText = msg && <p className="font-semibold text-destructive" role="alert">{msg}</p>;

  if (phase.name === "loading") {
    return (
      <Card>
        <CardHeader><CardTitle>Проверяем строки</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <progress className="w-full" />
          <p className="text-sm text-muted-foreground">Пока проверка не закончена, ничего не записывается.</p>
          <Button variant="outline" onClick={() => toInput()}>Отменить</Button>
        </CardContent>
      </Card>
    );
  }

  if (phase.name === "error") {
    return (
      <Card className="ring-destructive">
        <CardHeader><CardTitle>Ничего не записано</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p>Исправьте строки и проверьте ещё раз.</p>
          <ErrorList errors={errors} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => toInput()}>Исправить текст</Button>
            <Button variant="outline" onClick={() => toInput(true)}>Очистить</Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (phase.name === "nothing") {
    return (
      <Card>
        <CardHeader><CardTitle>Новых платежей нет</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <SkippedText s={phase.skipped} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => toInput(true)}>Вставить другую выписку</Button>
            <Link href="/statement/payments" className={buttonVariants({ variant: "outline" })}>Открыть платежи</Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (phase.name === "preview") {
    const { draft, saved } = phase;
    const dates = [...new Set(draft.add.map((r) => r.paidOn))].sort();
    const rateOf = (d: string) => saved[d] ?? parseRate(rates[d] ?? "");
    return (
      <Card>
        <CardHeader><CardTitle>Проверьте перед записью</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p>Курс НБ РК, тенге за 1 USD:</p>
          {dates.map((d) => (
            <div key={d} className="flex flex-wrap items-center gap-2">
              <label htmlFor={`rate-${d}`}>{ruDate(d)}</label>
              <Input id={`rate-${d}`} className="w-32" inputMode="decimal" placeholder="например 500"
                disabled={busy || saved[d] !== undefined}
                value={saved[d] ?? rates[d] ?? ""}
                onChange={(e) => { setRates({ ...rates, [d]: e.target.value }); setChecked(false); setMsg(""); }} />
              {saved[d] !== undefined && <span className="text-sm text-muted-foreground">уже сохранён, не меняется</span>}
              {saved[d] === undefined && rates[d] && !parseRate(rates[d]) && (
                <span className="text-sm text-destructive">неверный курс</span>
              )}
            </div>
          ))}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Номер</TableHead><TableHead>Дилер</TableHead><TableHead>Заказ</TableHead>
                <TableHead className="text-right">Тенге</TableHead><TableHead className="text-right">USD</TableHead>
                <TableHead>Будет</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {draft.add.map((r) => {
                const rate = rateOf(r.paidOn);
                return (
                  <TableRow key={r.receiptNo}>
                    <TableCell>{r.receiptNo}</TableCell><TableCell>{r.dealer}</TableCell><TableCell>{r.order}</TableCell>
                    <TableCell className="text-right">{num(r.kzt)}</TableCell>
                    <TableCell className="text-right">{rate ? num(toUsd(r.kzt, rate)) : "нет курса"}</TableCell>
                    <TableCell>
                      <StatusTag status={r.status} />
                      {r.reason && <div className="text-xs whitespace-normal text-muted-foreground">{r.reason}</div>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <SkippedText s={{ repeats: draft.repeats.length, foreign: draft.foreign, differs: draft.differs }} />
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={checked} disabled={busy}
              onChange={(e) => { setChecked(e.target.checked); setMsg(""); }} />
            Курс и суммы в долларах проверены
          </label>
          <p className="text-sm text-muted-foreground">Платёж «Учтён» изменить или удалить будет нельзя.</p>
          {errorText}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => write(draft, saved)}>
              {busy ? "Записываем…" : `Записать платежи: ${draft.add.length}`}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => toInput()}>Назад к тексту</Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (phase.name === "done") {
    return (
      <Card>
        <CardHeader><CardTitle>Записано платежей: {phase.added}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {phase.accepted !== null && (
            <p className="flex flex-wrap items-center gap-2">
              <StatusTag status="accepted" /> {phase.accepted}
              <StatusTag status="review" /> {phase.added - phase.accepted}
            </p>
          )}
          <SkippedText s={phase.skipped} />
          <h2 className="font-semibold">Итог за {ruDate(phase.day)}</h2>
          {phase.payments
            ? <DayTotal payments={phase.payments} day={phase.day} />
            : <p className="text-destructive">Платежи записаны, но итог дня не загрузился. Откройте «Платежи».</p>}
          <div className="flex flex-wrap gap-2">
            <Link href="/statement/payments?status=review" className={buttonVariants()}>Разобрать «На проверке»</Link>
            <Link href="/" className={buttonVariants({ variant: "outline" })}>Что с моими счетами</Link>
            <Button variant="outline" onClick={() => toInput(true)}>Вставить ещё</Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {errors.length > 0 && (
        <Card className="ring-destructive">
          <CardHeader><CardTitle>Что исправить</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">Это ошибки последней проверки. Список обновится после новой.</p>
            <ErrorList errors={errors} />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Вставьте строки вечерней выписки</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">Пять колонок с заголовком, разделитель «;» или «,».</p>
          <label htmlFor="text" className="text-sm text-muted-foreground">Строки выписки</label>
          <textarea id="text" spellCheck={false} wrap="off" value={text} placeholder={HEAD}
            onChange={(e) => { setText(e.target.value); setMsg(""); }}
            className="min-h-40 w-full rounded-lg border border-input bg-transparent p-3 font-mono text-xs leading-relaxed" />
          {errorText}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => check()}>Проверить строки</Button>
            <Button variant="outline" onClick={() => { setText(SAMPLE); setErrors([]); setMsg(""); }}>Подставить пример</Button>
            <Button variant="outline" onClick={() => { setText(BAD); setErrors([]); setMsg(""); }}>Пример с ошибками</Button>
          </div>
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
          <h1 className="mb-4 text-2xl font-semibold tracking-tight">Вечерняя выписка</h1>
          <Nav />
          <Statement key={session.user.id} session={session} />
        </main>
      )}
    </AuthGate>
  );
}
