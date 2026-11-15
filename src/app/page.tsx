"use client";

import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type Period = { id: string; name: string; starts_on: string; ends_on: string };
type Invoice = {
  id: string;
  owner_id: string;
  period_id: string;
  dealer_name: string;
  invoice_no: string;
  amount_usd: number;
  expires_on: string;
  extensions: number;
};

const MONTHS = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
];

function iso(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysLeft(expires: string) {
  const [y, m, d] = expires.split("-").map(Number);
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((new Date(y, m - 1, d).getTime() - t0.getTime()) / 86400000);
}

function StatusBadge({ days }: { days: number }) {
  if (days < 0) return <Badge variant="destructive">Истёк</Badge>;
  if (days === 0) return <Badge variant="destructive">Сегодня</Badge>;
  if (days === 1) return <Badge variant="secondary">Завтра</Badge>;
  return <Badge variant="outline">{days} дн.</Badge>;
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [msg, setMsg] = useState("");

  async function google() {
    setMsg("");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (error) setMsg(error.message);
  }

  async function magic() {
    setMsg("");
    if (!email) { setMsg("Введите почту."); return; }
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    setMsg(error ? error.message : "Ссылка для входа отправлена на почту.");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    if (mode === "up") {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin },
      });
      setMsg(error ? error.message : "Проверьте почту: отправили письмо для подтверждения.");
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setMsg(error.message);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 py-12">
      <Card>
        <CardHeader>
          <CardTitle>Резерв счетов</CardTitle>
          <CardDescription>
            Войдите, чтобы видеть счета дилеров и сроки резерва.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button variant="outline" className="w-full" onClick={google}>
            Войти через Google
          </Button>
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="email">Почта</Label>
              <Input id="email" type="email" required value={email}
                onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="password">Пароль</Label>
              <Input id="password" type="password" required minLength={6} value={password}
                onChange={(e) => setPassword(e.target.value)} />
            </div>
            <Button type="submit" className="w-full">
              {mode === "in" ? "Войти" : "Зарегистрироваться"}
            </Button>
          </form>
          <Button type="button" variant="outline" className="w-full" onClick={magic}>
            Войти по ссылке из письма
          </Button>
          <button type="button" className="text-sm text-muted-foreground underline"
            onClick={() => setMode(mode === "in" ? "up" : "in")}>
            {mode === "in" ? "Нет аккаунта? Регистрация" : "Уже есть аккаунт? Войти"}
          </button>
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>
    </main>
  );
}

type FormState = {
  id?: string;
  dealer_name: string;
  invoice_no: string;
  amount_usd: string;
  expires_on: string;
  extensions: string;
};

const emptyForm = (): FormState => {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return { dealer_name: "", invoice_no: "", amount_usd: "", expires_on: iso(d), extensions: "0" };
};

function Dashboard({ session }: { session: Session }) {
  const [role, setRole] = useState<"user" | "admin">("user");
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState("");

  const loadPeriods = useCallback(async () => {
    const { data: prof } = await supabase.from("profiles").select("role").eq("id", session.user.id).single();
    if (prof) setRole(prof.role);
    let { data } = await supabase.from("periods").select("*").order("starts_on", { ascending: false });
    if (!data || data.length === 0) {
      const now = new Date();
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      await supabase.from("periods").insert({
        name: `${MONTHS[now.getMonth()]} ${now.getFullYear()}`,
        starts_on: iso(first),
        ends_on: iso(last),
      });
      ({ data } = await supabase.from("periods").select("*").order("starts_on", { ascending: false }));
    }
    setPeriods(data ?? []);
    setPeriodId((cur) => cur || data?.[0]?.id || "");
  }, [session.user.id]);

  const loadInvoices = useCallback(async () => {
    if (!periodId) return;
    const { data, error } = await supabase.from("invoices").select("*")
      .eq("period_id", periodId).order("expires_on");
    if (error) setError(error.message);
    setInvoices(data ?? []);
  }, [periodId]);

  useEffect(() => { loadPeriods(); }, [loadPeriods]);
  useEffect(() => { loadInvoices(); }, [loadInvoices]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setError("");
    const row = {
      dealer_name: form.dealer_name,
      invoice_no: form.invoice_no,
      amount_usd: Number(form.amount_usd),
      expires_on: form.expires_on,
      extensions: Number(form.extensions),
    };
    const { error } = form.id
      ? await supabase.from("invoices").update(row).eq("id", form.id)
      : await supabase.from("invoices").insert({ ...row, period_id: periodId });
    if (error) { setError(error.message); return; }
    setForm(null);
    loadInvoices();
  }

  async function remove(id: string) {
    if (!confirm("Удалить счёт?")) return;
    const { error } = await supabase.from("invoices").delete().eq("id", id);
    if (error) setError(error.message);
    loadInvoices();
  }

  const burning = invoices.filter((i) => daysLeft(i.expires_on) <= 1).length;
  const period = periods.find((p) => p.id === periodId);

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-12">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Резерв счетов</h1>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            Период: {period ? period.name.toLowerCase() : "…"}
            <Badge variant={role === "admin" ? "default" : "outline"}>
              {role === "admin" ? "админ" : "пользователь"}
            </Badge>
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setForm(emptyForm())}>Добавить счёт</Button>
          <Button variant="outline" onClick={() => supabase.auth.signOut()}>Выйти</Button>
        </div>
      </header>

      <div className="mb-4 flex items-center gap-2">
        <Label htmlFor="period">Период</Label>
        <select id="period" value={periodId} onChange={(e) => setPeriodId(e.target.value)}
          className="h-9 rounded-md border bg-card px-2 text-sm">
          {periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {period && <span className="text-xs text-muted-foreground">{period.starts_on} — {period.ends_on}</span>}
      </div>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Горят: {burning}</CardTitle>
          <CardDescription>Напишите дилеру до конца рабочего дня, чтобы продлить резерв.</CardDescription>
        </CardHeader>
      </Card>

      {form && (
        <Card className="mb-6">
          <CardHeader><CardTitle>{form.id ? "Изменить счёт" : "Новый счёт"}</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="dealer">Дилер</Label>
                <Input id="dealer" required value={form.dealer_name}
                  onChange={(e) => setForm({ ...form, dealer_name: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="no">Номер счёта</Label>
                <Input id="no" required value={form.invoice_no}
                  onChange={(e) => setForm({ ...form, invoice_no: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="amount">Сумма, $</Label>
                <Input id="amount" type="number" min="0" step="0.01" required value={form.amount_usd}
                  onChange={(e) => setForm({ ...form, amount_usd: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="exp">Резерв до</Label>
                <Input id="exp" type="date" required value={form.expires_on}
                  onChange={(e) => setForm({ ...form, expires_on: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ext">Продлений (0–3)</Label>
                <Input id="ext" type="number" min="0" max="3" required value={form.extensions}
                  onChange={(e) => setForm({ ...form, extensions: e.target.value })} />
              </div>
              <div className="flex items-end gap-2">
                <Button type="submit">Сохранить</Button>
                <Button type="button" variant="outline" onClick={() => setForm(null)}>Отмена</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {error && <p className="mb-4 text-sm text-destructive">{error}</p>}

      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Дилер</TableHead>
                <TableHead>Счёт</TableHead>
                <TableHead className="text-right">Сумма, $</TableHead>
                <TableHead>Продл.</TableHead>
                <TableHead>Срок</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    Пока нет счетов. Нажмите «Добавить счёт».
                  </TableCell>
                </TableRow>
              )}
              {invoices.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="font-medium">{i.dealer_name}</TableCell>
                  <TableCell>{i.invoice_no}</TableCell>
                  <TableCell className="text-right">{Number(i.amount_usd).toLocaleString("ru-RU")}</TableCell>
                  <TableCell>{i.extensions} из 3</TableCell>
                  <TableCell><StatusBadge days={daysLeft(i.expires_on)} /></TableCell>
                  <TableCell className="space-x-1 text-right whitespace-nowrap">
                    <Button size="sm" variant="outline" onClick={() => setForm({
                      id: i.id, dealer_name: i.dealer_name, invoice_no: i.invoice_no,
                      amount_usd: String(i.amount_usd), expires_on: i.expires_on,
                      extensions: String(i.extensions),
                    })}>Изм.</Button>
                    <Button size="sm" variant="outline" onClick={() => remove(i.id)}>Удал.</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </main>
  );
}

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (!ready) return <main className="flex-1" />;
  return session ? <Dashboard session={session} /> : <Login />;
}
