// Задание 30: честный /api/health. OK только если база реально отвечает.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { GET } from "./route";

const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function call() {
  const res = await GET();
  return { status: res.status, body: await res.json() };
}

describe("/api/health", () => {
  it("база ответила: 200 и ok", async () => {
    globalThis.fetch = vi.fn(async () => Response.json(true)) as typeof fetch;
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "ok", db: "ok" });
  });

  it("база недоступна (сеть оборвана): 503 и down", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const { status, body } = await call();
    expect(status).toBe(503);
    expect(body).toMatchObject({ status: "down", db: "error" });
  });

  it("база ответила ошибкой 500: 503 и down", async () => {
    globalThis.fetch = vi.fn(async () => new Response("boom", { status: 500 })) as typeof fetch;
    const { status, body } = await call();
    expect(status).toBe(503);
    expect(body.status).toBe("down");
  });

  it("база ответила, но не «true»: 503, а не ложный OK", async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ message: "nope" })) as typeof fetch;
    const { status } = await call();
    expect(status).toBe(503);
  });

  it("не настроен адрес базы: 503", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const { status } = await call();
    expect(status).toBe(503);
  });
});
