/**
 * Pure rules for dead drops, kept free of server imports so tests can load
 * them directly.
 */

/** Case, extra spaces and surrounding spaces don't matter. */
export function normalisePassphrase(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

/**
 * Expiry shreds a drop with burned_at = expires_at, so a burn time at or
 * after the expiry means the clock ran out rather than the reader burning it.
 */
export function destroyedReason(
  burnedAt: Date,
  expiresAt: Date | null,
): "burned" | "expired" {
  return expiresAt && burnedAt.getTime() >= expiresAt.getTime()
    ? "expired"
    : "burned";
}

export function isExpired(expiresAt: Date | null, now = new Date()): boolean {
  return expiresAt !== null && expiresAt.getTime() <= now.getTime();
}
