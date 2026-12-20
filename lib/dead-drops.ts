import config from "@payload-config";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { sql } from "@payloadcms/db-postgres/drizzle";
import { getPayload } from "payload";

import {
  destroyedReason,
  isExpired,
  normalisePassphrase,
} from "@/lib/dead-drop-rules";
import { verifyPasscode } from "@/lib/private-access";
import { looksLikeToken } from "@/lib/tokens";

/**
 * Public side of dead drops (/dossier/<token>). The letter only leaves the
 * database through unlock(), after the passphrase, while the clock runs.
 * Every state change is one atomic UPDATE; expiry is enforced lazily on
 * every call by marking the drop destroyed before answering. Destroyed drops
 * keep their letter in the database; it just never leaves it again.
 */

export type DropState =
  | { state: "sealed"; serverNow: string }
  // expiresAt is null until the right passphrase starts the clock.
  | { state: "open"; expiresAt: string | null; serverNow: string }
  | { state: "destroyed"; reason: "burned" | "expired"; serverNow: string };

interface Row {
  id: number;
  openedAt: Date | null;
  expiresAt: Date | null;
  burnedAt: Date | null;
  passphraseHash: string | null;
}

async function db() {
  const payload = await getPayload({ config });
  return (payload.db as unknown as PostgresAdapter).drizzle;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return new Date(value as string | Date);
}

async function findRow(token: string): Promise<Row | null> {
  if (!looksLikeToken(token)) return null;
  const result = await (
    await db()
  ).execute(sql`
    SELECT id, opened_at, expires_at, burned_at, passphrase_hash
    FROM dead_drops WHERE token = ${token} LIMIT 1
  `);
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: Number(row["id"]),
    openedAt: toDate(row["opened_at"]),
    expiresAt: toDate(row["expires_at"]),
    burnedAt: toDate(row["burned_at"]),
    passphraseHash: (row["passphrase_hash"] as string | null) ?? null,
  };
}

/** Ends the drop for the reader without deleting anything. Expiry records burned_at = expires_at (see destroyedReason). */
async function markDestroyed(
  id: number,
  why: "burned" | "expired",
): Promise<void> {
  const burnedAt = why === "expired" ? sql`expires_at` : sql`now()`;
  await (
    await db()
  ).execute(sql`
    UPDATE dead_drops
    SET burned_at = ${burnedAt}
    WHERE id = ${id} AND burned_at IS NULL
  `);
}

/** Marks an expired drop destroyed, then describes it. Never includes the letter. */
async function stateOf(row: Row): Promise<DropState> {
  const serverNow = new Date().toISOString();
  if (row.burnedAt) {
    return {
      state: "destroyed",
      reason: destroyedReason(row.burnedAt, row.expiresAt),
      serverNow,
    };
  }
  if (!row.openedAt) return { state: "sealed", serverNow };
  if (isExpired(row.expiresAt)) {
    await markDestroyed(row.id, "expired");
    return { state: "destroyed", reason: "expired", serverNow };
  }
  return {
    state: "open",
    expiresAt: row.expiresAt?.toISOString() ?? null,
    serverNow,
  };
}

export async function publicState(token: string): Promise<DropState | null> {
  const row = await findRow(token);
  return row ? stateOf(row) : null;
}

/** Marks the drop opened, once. The clock starts at the first right passphrase. */
export async function openDrop(token: string): Promise<DropState | null> {
  if (!looksLikeToken(token)) return null;
  await (
    await db()
  ).execute(sql`
    UPDATE dead_drops
    SET opened_at = now()
    WHERE token = ${token} AND opened_at IS NULL AND burned_at IS NULL
  `);
  return publicState(token);
}

/** The open drop's id if the passphrase is right, else its current state. */
async function verify(
  token: string,
  passphrase: string,
): Promise<{ id: number } | { state: DropState | null }> {
  const row = await findRow(token);
  if (!row) return { state: null };
  const state = await stateOf(row);
  if (state.state !== "open" || !row.passphraseHash) return { state };
  const ok = await verifyPasscode(
    normalisePassphrase(passphrase),
    row.passphraseHash,
  );
  return ok ? { id: row.id } : { state };
}

export type UnlockResult =
  | { ok: true; letter: string; expiresAt: string; serverNow: string }
  | { ok: false; state: DropState | null };

/** The first right passphrase starts the clock; later ones resume it. */
export async function unlockDrop(
  token: string,
  passphrase: string,
): Promise<UnlockResult> {
  const checked = await verify(token, passphrase);
  if (!("id" in checked)) return { ok: false, state: checked.state };
  const result = await (
    await db()
  ).execute(sql`
    UPDATE dead_drops
    SET expires_at = COALESCE(
      expires_at,
      now() + COALESCE(session_minutes, 1) * interval '1 minute'
    )
    WHERE id = ${checked.id} AND burned_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())
    RETURNING letter, expires_at
  `);
  const row = result.rows[0];
  const expiresAt = toDate(row?.["expires_at"]);
  if (!row || !expiresAt) return { ok: false, state: await publicState(token) };
  return {
    ok: true,
    letter: str(row["letter"]),
    expiresAt: expiresAt.toISOString(),
    serverNow: new Date().toISOString(),
  };
}

export type AcceptResult =
  { ok: true; phrase: string } | { ok: false; state: DropState | null };

export async function acceptDrop(
  token: string,
  passphrase: string,
): Promise<AcceptResult> {
  const checked = await verify(token, passphrase);
  if (!("id" in checked)) return { ok: false, state: checked.state };
  const result = await (
    await db()
  ).execute(sql`
    UPDATE dead_drops SET accepted_at = COALESCE(accepted_at, now())
    WHERE id = ${checked.id} AND burned_at IS NULL AND expires_at > now()
    RETURNING confirmation_phrase
  `);
  const row = result.rows[0];
  if (!row) return { ok: false, state: await publicState(token) };
  return { ok: true, phrase: str(row["confirmation_phrase"]) };
}

/** Destroys the drop. Already burned or expired counts as done. */
export async function burnDrop(
  token: string,
  passphrase: string,
): Promise<DropState | null> {
  const checked = await verify(token, passphrase);
  if ("id" in checked) await markDestroyed(checked.id, "burned");
  return publicState(token);
}
