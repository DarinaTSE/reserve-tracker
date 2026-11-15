import { createBrowserClient } from "@supabase/ssr";

// Публичные значения (URL и publishable-ключ): доступ к данным защищён правилами RLS в базе
export const supabase = createBrowserClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
);
