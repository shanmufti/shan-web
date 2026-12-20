import { APIError, type CollectionConfig } from "payload";

import { normalisePassphrase } from "@/lib/dead-drop-rules";
import { hashPasscode } from "@/lib/private-access";
import { newToken } from "@/lib/tokens";
import { siteUrl } from "@/lib/site-url";

import { privateAccess } from "./access";

/**
 * One-reader letters behind a link and a passphrase (/dossier/<token>).
 * The letter is pasted here, never committed. The right passphrase starts a
 * server-side clock; burning it or running out of time ends it for the
 * reader. Nothing is deleted: the letter stays here, and "New link" sends it
 * again on a fresh link and clock.
 */
export const DeadDrops: CollectionConfig = {
  slug: "dead-drops",
  labels: { singular: "Dead drop", plural: "Dead drops" },
  admin: {
    group: "Vault",
    useAsTitle: "label",
    defaultColumns: ["label", "openedAt", "acceptedAt", "burnedAt"],
    description:
      "A letter for one reader. The link and passphrase open it for a limited time, then it's destroyed. To send it again, open the drop, tick New link and save.",
  },
  access: privateAccess,
  defaultSort: "-createdAt",
  hooks: {
    beforeValidate: [
      ({ data, operation }) => {
        if (operation === "create" && data && !data["token"]) {
          data["token"] = newToken();
        }
        return data;
      },
    ],
    beforeChange: [
      async ({ data, originalDoc, operation }) => {
        const next = data as {
          passphrase?: string | null;
          passphraseHash?: string | null;
          refreshLink?: boolean | null;
          token?: string;
          openedAt?: string | null;
          expiresAt?: string | null;
          acceptedAt?: string | null;
          burnedAt?: string | null;
        };
        const refresh = operation === "update" && next.refreshLink === true;
        next.refreshLink = false;
        if (
          !refresh &&
          (originalDoc as { burnedAt?: unknown } | undefined)?.burnedAt
        ) {
          throw new APIError(
            "This drop has been destroyed. Tick New link and save to send it again.",
            400,
            undefined,
            true,
          );
        }
        if (refresh) {
          // Same letter, new link, fresh clock. The old link stops working.
          next.token = newToken();
          next.openedAt = null;
          next.expiresAt = null;
          next.acceptedAt = null;
          next.burnedAt = null;
        }
        const passphrase = normalisePassphrase(next.passphrase ?? "");
        if (passphrase) next.passphraseHash = await hashPasscode(passphrase);
        // Never persist the plaintext passphrase.
        next.passphrase = null;
        if (operation === "create" && !next.passphraseHash) {
          throw new APIError("Set a passphrase.", 400, undefined, true);
        }
        return next;
      },
    ],
  },
  fields: [
    {
      name: "label",
      type: "text",
      required: true,
      admin: { description: "Only you see this, e.g. who it's for." },
    },
    {
      name: "letter",
      type: "textarea",
      required: true,
      admin: { description: "Shown to the reader after the passphrase." },
    },
    {
      name: "confirmationPhrase",
      type: "text",
      defaultValue: "I HAVE SEEN A TUESDAY.",
      admin: { description: "Shown after they accept the mission." },
    },
    {
      name: "passphrase",
      label: "New passphrase",
      type: "text",
      admin: {
        description:
          "Case and extra spaces are ignored. Only a hash is stored; leave blank to keep the current one.",
      },
    },
    {
      name: "passphraseHash",
      type: "text",
      admin: { hidden: true },
    },
    {
      name: "sessionMinutes",
      label: "Session minutes",
      type: "number",
      min: 1,
      max: 240,
      defaultValue: 1,
      admin: {
        description:
          "How long the letter stays readable once the right passphrase is entered.",
      },
    },
    {
      type: "row",
      fields: ["openedAt", "expiresAt", "acceptedAt", "burnedAt"].map(
        (name) => ({
          name,
          type: "date" as const,
          admin: {
            readOnly: true,
            date: { pickerAppearance: "dayAndTime" as const },
          },
        }),
      ),
    },
    {
      name: "token",
      type: "text",
      unique: true,
      index: true,
      admin: {
        readOnly: true,
        description: "Set automatically when the drop is created.",
      },
    },
    {
      name: "link",
      type: "text",
      virtual: true,
      admin: {
        readOnly: true,
        description: "Send this, and the passphrase separately.",
      },
      hooks: {
        afterRead: [
          ({ siblingData }: { siblingData?: { token?: unknown } }) =>
            typeof siblingData?.token === "string"
              ? `${siteUrl()}/dossier/${siblingData.token}`
              : undefined,
        ],
      },
    },
    {
      name: "refreshLink",
      label: "New link",
      type: "checkbox",
      virtual: true,
      admin: {
        // Virtual fields are read-only in the admin unless set otherwise.
        readOnly: false,
        // Only on saved drops: a new drop gets its first link on create.
        condition: (data) => Boolean(data["token"]),
        description:
          "Tick and save to send this letter again: it gets a new link and a fresh clock, and the old link stops working.",
      },
    },
  ],
};
