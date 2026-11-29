"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { AuthGate } from "@/components/AuthGate";
import { Nav } from "@/components/Nav";

function Content() {
  const { id } = useParams<{ id: string }>();
  return <p className="text-sm text-muted-foreground">Экран в разработке: {id}</p>;
}

export default function Page() {
  return (
    <AuthGate>
      {() => (
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-12">
          <h1 className="mb-4 text-2xl font-semibold tracking-tight">Платёж</h1>
          <Nav />
          <Suspense fallback={<p>Загрузка…</p>}><Content /></Suspense>
        </main>
      )}
    </AuthGate>
  );
}
