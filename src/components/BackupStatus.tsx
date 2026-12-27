"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { backupState, type BackupState } from "@/lib/backup";

// Только для админа (вызывается из страницы по роли; саму таблицу всё равно защищает RLS).
export function BackupStatus() {
  const [state, setState] = useState<BackupState | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    supabase.from("backup_status").select("last_success_at").maybeSingle().then(({ data, error }) => {
      if (error) setErr(error.message);
      else setState(backupState(data?.last_success_at));
    });
  }, []);

  if (err) return <p className="mb-4 text-sm font-semibold text-destructive" role="alert">Статус бэкапа не прочитан: {err}</p>;
  if (!state) return null;
  const bad = state.level !== "ok";
  return (
    <p className={`mb-4 text-sm ${bad ? "font-semibold text-destructive" : "text-muted-foreground"}`} role={bad ? "alert" : undefined}>
      Последняя успешная копия: {state.text}
    </p>
  );
}
