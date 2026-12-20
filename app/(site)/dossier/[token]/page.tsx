import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { DeadDropTerminal } from "@/components/dossier/dead-drop-terminal";
import { publicState } from "@/lib/dead-drops";
import { shareSlugExists } from "@/lib/share-links";
import { looksLikeToken } from "@/lib/tokens";

// Generic on purpose: link previews must not hint at what's inside.
export const metadata: Metadata = {
  title: { absolute: "Secure terminal" },
  description: "Secure terminal",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  openGraph: {
    title: "Secure terminal",
    description: "Secure terminal",
    images: [],
  },
  twitter: { card: "summary", title: "Secure terminal", images: [] },
};

// Token links are checked against the database on every request.
export const instant = false;

// A known (placeholder) param list makes any other token render before the
// response starts, instead of streaming into a prerendered fallback shell.
export function generateStaticParams() {
  return [{ token: "__none__" }];
}

export default async function DossierPage({
  params,
}: Readonly<{ params: Promise<{ token: string }> }>) {
  const { token } = await params;
  // Real 404 status for unknown links (see lib/share-links.ts).
  if (
    !looksLikeToken(token) ||
    !(await shareSlugExists("dead-drops", "token", token))
  ) {
    notFound();
  }
  await connection();
  // State only: the letter is never part of this page.
  const state = await publicState(token);
  if (!state) notFound();
  return <DeadDropTerminal token={token} initial={state} />;
}
