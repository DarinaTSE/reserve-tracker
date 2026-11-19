import { createClient } from "npm:@supabase/supabase-js@2";

// Вход и подтверждение телефона кодом через WhatsApp (Twilio).
// Сами правила кода (одноразовость, срок, получатель, попытки) живут в базе — см. миграцию verification_codes.
// verify_jwt выключен: вход по телефону идёт ДО появления сессии; действия «add»/«confirm» проверяют JWT вручную.

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

// Отправка кода через Twilio. Канал выбирается по секретам:
//  • TWILIO_SMS_FROM задан — SMS (работает и на пробном тарифе на проверенные номера);
//  • иначе WhatsApp: песочница принимает только шаблоны (TWILIO_CONTENT_SID, переменная {{1}} = код),
//    а боевой номер — обычный текст.
//
// ТЕСТОВЫЙ РЕЖИМ: если секрет PHONE_AUTH_DELIVERY = log, код никуда не отправляется, а записывается в журнал функции
// (Supabase → Edge Functions → phone-auth → Logs). Нужен для разработки и учебной проверки, пока нет платного провайдера.
// Все правила кода (одноразовость, срок, получатель, попытки) в этом режиме работают как обычно. На боевом сервисе секрет удаляют.
const testMode = () => Deno.env.get("PHONE_AUTH_DELIVERY") === "log";

async function sendCode(to: string, code: string) {
  if (testMode()) {
    console.log(`test_delivery recipient=${to} code=${code}`);
    return;
  }
  const sid = Deno.env.get("TWILIO_ACCOUNT_SID");
  const token = Deno.env.get("TWILIO_AUTH_TOKEN");
  const smsFrom = Deno.env.get("TWILIO_SMS_FROM");
  const waFrom = Deno.env.get("TWILIO_WHATSAPP_FROM");
  const contentSid = Deno.env.get("TWILIO_CONTENT_SID");
  if (!sid || !token || !(smsFrom || waFrom)) throw new Error("provider_not_configured");
  const text = `Код подтверждения: ${code}. Действует 5 минут. Никому его не сообщайте.`;
  const params = new URLSearchParams();
  let from: string;
  if (smsFrom) {
    from = smsFrom;
    params.set("From", smsFrom);
    params.set("To", to);
    params.set("Body", text);
  } else {
    from = waFrom!;
    params.set("From", waFrom!);
    params.set("To", `whatsapp:${to}`);
    if (contentSid) {
      params.set("ContentSid", contentSid);
      params.set("ContentVariables", JSON.stringify({ "1": code }));
    } else {
      params.set("Body", text);
    }
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${sid}:${token}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });
  if (!res.ok) {
    // В журнал пишем только HTTP-статус, код и текст ошибки Twilio — без секретов и без самого кода
    let detail = "";
    try {
      const j = await res.json();
      detail = ` twilio_code=${j.code} message=${String(j.message ?? "").slice(0, 200)}`;
    } catch { /* тело не JSON */ }
    console.error(`twilio_error status=${res.status} from=${from}${detail}`);
    throw new Error("provider_error_" + res.status);
  }
}

const normalize = async (phone: string) => {
  const { data, error } = await admin.rpc("normalize_recipient", { p_channel: "phone", p_value: phone });
  return error ? null : (data as string);
};

async function issueAndSend(to: string) {
  const { data: code, error } = await admin.rpc("issue_code", { p_channel: "phone", p_recipient: to });
  if (error) return error.code === "54000" ? "too_many" : "bad_request";
  await sendCode(to, code as string);
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const action = String(b.action ?? "");
  const code = String(b.code ?? "");
  const phone = await normalize(String(b.phone ?? ""));
  if (!phone) return json({ error: "bad_phone" }, 400);

  try {
    // ---- Привязка телефона к уже вошедшему аккаунту ----
    if (action === "add" || action === "confirm") {
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data, error } = await admin.auth.getUser(jwt);
      if (error || !data.user) return json({ error: "unauthorized" }, 401);
      const uid = data.user.id;

      if (action === "add") {
        // Номер уже подтверждён другим аккаунтом: код не отправляем (чужой номер не «украсть» и не заспамить)
        const { data: owner } = await admin.rpc("account_for_login", { p_channel: "phone", p_value: phone });
        if (owner && owner !== uid) return json({ ok: true });
        await admin.rpc("add_login_method", { p_user: uid, p_channel: "phone", p_value: phone });
        const err = await issueAndSend(phone);
        if (err) return json({ error: err }, err === "too_many" ? 429 : 400);
        return json({ ok: true, test_mode: testMode() });
      }

      const { data: ok, error: e3 } = await admin.rpc("confirm_login_method", {
        p_user: uid, p_channel: "phone", p_value: phone, p_code: code,
      });
      if (e3) return json({ error: e3.code === "23505" ? "phone_taken" : "bad_request" }, 400);
      return ok ? json({ ok: true }) : json({ error: "invalid_code" }, 400);
    }

    // ---- Вход по телефону (до сессии) ----
    if (action === "login-start") {
      const { data: uid } = await admin.rpc("account_for_login", { p_channel: "phone", p_value: phone });
      if (uid) await issueAndSend(phone).catch(() => {});
      return json({ ok: true, test_mode: testMode() }); // не раскрываем, есть ли такой номер
    }

    if (action === "login-finish") {
      const { data: ok } = await admin.rpc("verify_code", { p_channel: "phone", p_recipient: phone, p_code: code });
      if (!ok) return json({ error: "invalid_code" }, 400);
      const { data: uid } = await admin.rpc("account_for_login", { p_channel: "phone", p_value: phone });
      if (!uid) return json({ error: "invalid_code" }, 400);
      const { data: u } = await admin.auth.admin.getUserById(uid as string);
      const email = u?.user?.email;
      if (!email) return json({ error: "no_email" }, 400);
      const { data: link, error: le } = await admin.auth.admin.generateLink({ type: "magiclink", email });
      if (le || !link?.properties?.hashed_token) return json({ error: "session_failed" }, 500);
      return json({ ok: true, token_hash: link.properties.hashed_token });
    }

    return json({ error: "unknown_action" }, 400);
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    if (m === "provider_not_configured") return json({ error: "provider_not_configured" }, 503);
    return json({ error: "send_failed" }, 502);
  }
});
