"use client";

import { AuthGate } from "@/components/AuthGate";
import { Nav } from "@/components/Nav";

export default function Page() {
  return (
    <AuthGate>
      {() => (
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-12">
          <h1 className="mb-4 text-2xl font-semibold tracking-tight">Вечерняя выписка</h1>
          <Nav />
          <p className="text-sm text-muted-foreground">Экран в разработке.</p>
        </main>
      )}
    </AuthGate>
  );
}
