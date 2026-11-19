import { supabase } from "./supabase";

type Action = "add" | "confirm" | "login-start" | "login-finish";

// Вызов серверной функции phone-auth. Возвращает код ошибки, а не бросает исключение.
export async function callPhone(
  action: Action,
  payload: { phone: string; code?: string },
): Promise<{ ok: true; data: { token_hash?: string; test_mode?: boolean } } | { ok: false; error: string }> {
  const { data, error } = await supabase.functions.invoke("phone-auth", { body: { action, ...payload } });
  if (error) {
    let code = "request_failed";
    try {
      const body = await (error as { context?: Response }).context?.json();
      code = body?.error ?? code;
    } catch { /* тело ответа не прочитать — оставляем общий код */ }
    return { ok: false, error: code };
  }
  return { ok: true, data: data ?? {} };
}

const TEXTS: Record<string, string> = {
  invalid_code: "Неверный или просроченный код.",
  bad_phone: "Проверьте номер: например, +7 701 123 45 67.",
  too_many: "Слишком много кодов для этого номера. Попробуйте через час.",
  provider_not_configured: "Отправка кодов ещё не настроена.",
  send_failed: "Не удалось отправить код. Попробуйте ещё раз.",
  phone_taken: "Этот номер уже подтверждён другим аккаунтом.",
  unauthorized: "Войдите в аккаунт заново.",
};
// Подсказка для тестового режима: код не отправляется, а записывается в журнал функции
export const TEST_MODE_HINT =
  "Тестовый режим: код не отправляется, его можно посмотреть в журнале функции phone-auth (Supabase → Edge Functions → phone-auth → Logs).";

export const phoneErrorText = (e: string) => TEXTS[e] ?? "Не получилось. Попробуйте ещё раз.";
