"use server";

import {
  acceptDrop,
  burnDrop,
  openDrop,
  unlockDrop,
  type AcceptResult,
  type DropState,
  type UnlockResult,
} from "@/lib/dead-drops";

// Inputs come from the browser: check their shape, never log them.
function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export async function openDossier(token: unknown): Promise<DropState | null> {
  return openDrop(clean(token, 64));
}

export async function unlockDossier(
  token: unknown,
  passphrase: unknown,
): Promise<UnlockResult> {
  return unlockDrop(clean(token, 64), clean(passphrase, 200));
}

export async function acceptDossier(
  token: unknown,
  passphrase: unknown,
): Promise<AcceptResult> {
  return acceptDrop(clean(token, 64), clean(passphrase, 200));
}

export async function burnDossier(
  token: unknown,
  passphrase: unknown,
): Promise<DropState | null> {
  return burnDrop(clean(token, 64), clean(passphrase, 200));
}
