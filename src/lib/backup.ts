// Урок 9: «последняя успешная копия» показывается там, куда смотрят каждый день.
// Нет даты или она старше 36 часов (ночной бэкап пропустил сутки) — это тревога, а не тихая строка.
export const STALE_HOURS = 36;

export type BackupState = { level: "ok" | "stale" | "none"; text: string };

export function backupState(lastIso: string | null | undefined, now: Date = new Date()): BackupState {
  if (!lastIso) return { level: "none", text: "Копий ещё не было" };
  const last = new Date(lastIso);
  const when = last.toLocaleString("ru-RU", {
    timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const hours = (now.getTime() - last.getTime()) / 3_600_000;
  return hours > STALE_HOURS
    ? { level: "stale", text: `${when} (Алматы): копии больше ${STALE_HOURS} часов, проверьте бэкап` }
    : { level: "ok", text: `${when} (Алматы)` };
}
