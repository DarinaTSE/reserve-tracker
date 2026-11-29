"use client";

import Link from "next/link";

const LINKS = [
  ["/", "Счета"],
  ["/statement", "Вставить выписку"],
  ["/statement/payments", "Платежи"],
] as const;

export function Nav() {
  return (
    <nav className="mb-4 flex flex-wrap gap-4 text-sm">
      {LINKS.map(([href, text]) => (
        <Link key={href} href={href} className="underline underline-offset-4">{text}</Link>
      ))}
    </nav>
  );
}
