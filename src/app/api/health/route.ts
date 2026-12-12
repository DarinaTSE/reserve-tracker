// Честная проверка «жив ли сервис»: 200 только если приложение работает и база реально ответила на запрос.
// Иначе 503. Секретов и данных пользователей в ответе нет.
import { connection } from "next/server";

export async function GET() {
  await connection(); // ответ считается при каждом запросе, а не при сборке
  const time = new Date().toISOString();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  let db: "ok" | "error" = "error";
  try {
    if (url && key) {
      // функция health_check() (миграция 20261212100000) выполняется в самой базе
      const res = await fetch(`${url}/rest/v1/rpc/health_check`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: "{}",
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      db = res.ok && (await res.json()) === true ? "ok" : "error";
    }
  } catch {
    db = "error";
  }
  const ok = db === "ok";
  return Response.json(
    { status: ok ? "ok" : "down", db, time },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
