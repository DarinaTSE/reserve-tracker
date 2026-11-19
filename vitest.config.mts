import { defineConfig } from "vitest/config";

// Тесты базы ходят по сети к Supabase (Франкфурт): при медленном интернете один тест может идти больше 5 секунд,
// поэтому таймаут увеличен. Без этого медленная сеть даёт «ложное» падение, не связанное с правилами.
export default defineConfig({
  test: {
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
