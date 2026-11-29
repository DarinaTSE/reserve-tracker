"use client";

// Общий вход для всех адресов: форма входа, затем обязательное подтверждение телефона
import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { callPhone, phoneErrorText, TEST_MODE_HINT } from "@/lib/phone";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Render = (session: Session) => React.ReactNode;

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [msg, setMsg] = useState("");
  const [pPhone, setPPhone] = useState("");
  const [pCode, setPCode] = useState("");
  const [pSent, setPSent] = useState(false);

  async function phoneStart() {
    setMsg("");
    const r = await callPhone("login-start", { phone: pPhone });
    if (!r.ok) { setMsg(phoneErrorText(r.error)); return; }
    setPSent(true);
    setMsg(r.data.test_mode ? TEST_MODE_HINT : "Если номер подтверждён в аккаунте, мы отправили код.");
  }

  async function phoneFinish() {
    setMsg("");
    const r = await callPhone("login-finish", { phone: pPhone, code: pCode });
    if (!r.ok || !r.data.token_hash) { setMsg(phoneErrorText(r.ok ? "invalid_code" : r.error)); return; }
    const { error } = await supabase.auth.verifyOtp({ token_hash: r.data.token_hash, type: "email" });
    if (error) setMsg("Не удалось войти по коду. Попробуйте ещё раз.");
  }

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
          <div className="space-y-2 border-t pt-4">
            <Label htmlFor="phone">Вход по телефону (код подтверждения)</Label>
            <Input id="phone" type="tel" placeholder="+7 701 123 45 67" value={pPhone}
              onChange={(e) => setPPhone(e.target.value)} />
            {!pSent ? (
              <Button type="button" variant="outline" className="w-full" onClick={phoneStart}>
                Получить код
              </Button>
            ) : (
              <>
                <Input inputMode="numeric" placeholder="Код подтверждения" value={pCode}
                  onChange={(e) => setPCode(e.target.value)} />
                <Button type="button" className="w-full" onClick={phoneFinish}>Войти по коду</Button>
              </>
            )}
          </div>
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

// Телефон обязателен: пока номер не подтверждён кодом, показываем только шаг подтверждения
function PhoneGate({ onDone }: { onDone: () => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState("");

  async function send() {
    setMsg("");
    const r = await callPhone("add", { phone });
    if (!r.ok) { setMsg(phoneErrorText(r.error)); return; }
    setSent(true);
    setMsg(r.data.test_mode ? TEST_MODE_HINT : "Код отправлен. Он действует 5 минут.");
  }

  async function confirm() {
    setMsg("");
    const r = await callPhone("confirm", { phone, code });
    if (!r.ok) { setMsg(phoneErrorText(r.error)); return; }
    onDone();
  }

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 py-12">
      <Card>
        <CardHeader>
          <CardTitle>Подтвердите телефон</CardTitle>
          <CardDescription>
            Номер привязывается к вашему аккаунту после подтверждения кодом. После этого можно входить и по телефону.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="gate-phone">Номер телефона</Label>
            <Input id="gate-phone" type="tel" placeholder="+7 701 123 45 67" value={phone}
              onChange={(e) => setPhone(e.target.value)} />
          </div>
          {!sent ? (
            <Button className="w-full" onClick={send}>Отправить код</Button>
          ) : (
            <>
              <div className="space-y-1">
                <Label htmlFor="gate-code">Код подтверждения</Label>
                <Input id="gate-code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
              <Button className="w-full" onClick={confirm}>Подтвердить</Button>
            </>
          )}
          <Button variant="outline" className="w-full" onClick={() => supabase.auth.signOut()}>Выйти</Button>
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>
    </main>
  );
}

function Authed({ session, children }: { session: Session; children: Render }) {
  const [hasPhone, setHasPhone] = useState<boolean | null>(null);

  const check = useCallback(async () => {
    const { data } = await supabase
      .from("login_methods")
      .select("confirmed_at")
      .eq("channel", "phone")
      .not("confirmed_at", "is", null)
      .limit(1);
    setHasPhone((data ?? []).length > 0);
  }, []);

  useEffect(() => { check(); }, [check]);

  if (hasPhone === null) return <main className="flex-1" />;
  return hasPhone ? <>{children(session)}</> : <PhoneGate onDone={check} />;
}

export function AuthGate({ children }: { children: Render }) {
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
  return session ? <Authed session={session}>{children}</Authed> : <Login />;
}
