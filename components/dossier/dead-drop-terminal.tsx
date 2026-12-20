"use client";

import { useEffect, useState, type ReactNode } from "react";

import {
  acceptDossier,
  burnDossier,
  openDossier,
  unlockDossier,
} from "@/lib/actions/dead-drops";
import type { DropState } from "@/lib/dead-drops";

import "./dead-drop-terminal.css";

type View =
  "sealed" | "open" | "reading" | "accepted" | "burning" | "burned" | "expired";

const TYPE_MS = 15;
const BURN_SECONDS = 5;
const BOOT_LINES = [
  "ESTABLISHING SECURE LINK ........ OK",
  "VERIFYING HANDSET ............... OK",
  "CHECKING FOR TAILS .............. NONE",
  "DOSSIER LOCATED ................. 1",
];
const BUTTON =
  "border border-current px-6 py-3 tracking-[0.3em] hover:bg-[#7dffa0] hover:text-black disabled:opacity-50";

function initialView(state: DropState): View {
  return state.state === "destroyed" ? state.reason : state.state;
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(total / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function DeadDropTerminal({
  token,
  initial,
}: Readonly<{ token: string; initial: DropState }>) {
  const [view, setView] = useState<View>(initialView(initial));
  const [expiresAt, setExpiresAt] = useState<string | null>(
    initial.state === "open" ? initial.expiresAt : null,
  );
  // Server clock minus browser clock, so the countdown matches the server.
  const [skew, setSkew] = useState(
    () => Date.parse(initial.serverNow) - Date.now(),
  );
  const [remaining, setRemaining] = useState<number | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [letter, setLetter] = useState("");
  const [phrase, setPhrase] = useState("");
  const [burnCount, setBurnCount] = useState(BURN_SECONDS);
  const [error, setError] = useState("");
  const [denials, setDenials] = useState(0);
  const [busy, setBusy] = useState(false);

  const clockRunning =
    view === "open" || view === "reading" || view === "accepted";

  function wipe() {
    setLetter("");
    setPhrase("");
    setPassphrase("");
  }

  function apply(state: DropState | null) {
    if (!state) {
      wipe();
      setView("burned");
      return;
    }
    setSkew(Date.parse(state.serverNow) - Date.now());
    if (state.state === "destroyed") {
      wipe();
      setView(state.reason);
    } else {
      if (state.state === "open") setExpiresAt(state.expiresAt);
      setView(state.state);
    }
  }

  // Tick the countdown; at zero, drop everything held in the browser.
  useEffect(() => {
    if (!clockRunning || !expiresAt) return undefined;
    const tick = () => {
      const left = Date.parse(expiresAt) - (Date.now() + skew);
      setRemaining(left);
      if (left <= 0) {
        wipe();
        setView("expired");
      }
    };
    const id = window.setInterval(tick, 250);
    return () => {
      window.clearInterval(id);
    };
  }, [clockRunning, expiresAt, skew]);

  // Self-destruct countdown, then destroy on the server.
  useEffect(() => {
    if (view !== "burning") return undefined;
    const id = window.setTimeout(() => {
      if (burnCount > 1) {
        setBurnCount(burnCount - 1);
        return;
      }
      const pass = passphrase;
      wipe();
      void burnDossier(token, pass).then((state) => {
        apply(state?.state === "destroyed" ? state : null);
      });
    }, 1000);
    return () => {
      window.clearTimeout(id);
    };
    // apply/wipe only set state; passphrase is read once at the end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, burnCount, token]);

  async function onOpen() {
    setBusy(true);
    apply(await openDossier(token));
    setBusy(false);
  }

  async function onSubmit() {
    if (!passphrase.trim()) return;
    setBusy(true);
    setError("");
    const result = await unlockDossier(token, passphrase);
    setBusy(false);
    if (result.ok) {
      setSkew(Date.parse(result.serverNow) - Date.now());
      setExpiresAt(result.expiresAt);
      setLetter(result.letter);
      setView("reading");
    } else if (result.state?.state === "open") {
      setError("Passphrase not recognised. Please do not apologise.");
      setDenials((n) => n + 1);
    } else {
      apply(result.state);
    }
  }

  async function onAccept() {
    setBusy(true);
    const result = await acceptDossier(token, passphrase);
    setBusy(false);
    if (result.ok) {
      setPhrase(result.phrase);
      setView("accepted");
    } else {
      apply(result.state);
    }
  }

  function onBurn() {
    setBurnCount(BURN_SECONDS);
    setView("burning");
  }

  const shaking = view === "burning" && burnCount <= 2;

  return (
    <div className={`dd-screen ${shaking ? "dd-shake" : ""}`}>
      {view === "burned" || view === "expired" ? (
        <div className="dd-static" aria-hidden="true" />
      ) : null}

      <div className="relative mx-auto flex min-h-full max-w-2xl flex-col px-5 py-6 sm:px-8 sm:py-10">
        <header className="flex items-baseline justify-between gap-4 text-xs tracking-[0.2em] sm:text-sm">
          <span className="dd-glow">MI6 // SECURE TERMINAL</span>
          {clockRunning && remaining !== null ? (
            <span
              className="dd-clock text-base sm:text-lg"
              role="timer"
              aria-label="Time left"
            >
              {formatClock(remaining)}
            </span>
          ) : null}
        </header>

        <div className="mt-10 flex-1 sm:mt-16" aria-live="polite">
          {view === "sealed" ? <Sealed busy={busy} onOpen={onOpen} /> : null}
          {view === "open" ? (
            <Passphrase
              key={denials}
              value={passphrase}
              onChange={setPassphrase}
              onSubmit={onSubmit}
              busy={busy}
              error={error}
              denied={denials > 0}
            />
          ) : null}
          {view === "reading" || view === "accepted" || view === "burning" ? (
            <Dossier
              view={view}
              letter={letter}
              phrase={phrase}
              burnCount={burnCount}
              busy={busy}
              onAccept={onAccept}
              onBurn={onBurn}
            />
          ) : null}
          {view === "burned" ? (
            <Gone>
              This dossier has been destroyed. Or recycled. We understand Canada
              recycles.
            </Gone>
          ) : null}
          {view === "expired" ? (
            <Gone>Session expired. The file has been recycled.</Gone>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Sealed({
  busy,
  onOpen,
}: Readonly<{ busy: boolean; onOpen: () => Promise<void> }>) {
  return (
    <div className="space-y-8">
      <p className="dd-glow dd-cursor text-lg">INCOMING TRANSMISSION</p>
      <button
        type="button"
        onClick={() => {
          void onOpen();
        }}
        disabled={busy}
        className={BUTTON}
      >
        OPEN
      </button>
    </div>
  );
}

function Passphrase({
  value,
  onChange,
  onSubmit,
  busy,
  error,
  denied,
}: Readonly<{
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => Promise<void>;
  busy: boolean;
  error: string;
  denied: boolean;
}>) {
  return (
    <div className="space-y-8">
      <ul className="dd-glow space-y-1 text-xs sm:text-sm">
        {BOOT_LINES.map((line, i) => (
          <li
            key={line}
            className={denied ? "" : "dd-boot-line"}
            style={{ animationDelay: `${300 + i * 350}ms` }}
          >
            {line}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void onSubmit();
        }}
        className={`${denied ? "dd-denied" : ""} space-y-4`}
      >
        <label htmlFor="passphrase" className="dd-glow block tracking-[0.2em]">
          ENTER PASSPHRASE
        </label>
        <input
          id="passphrase"
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className="w-full border-b border-current bg-transparent py-2 text-lg tracking-[0.2em] uppercase outline-none"
        />
        <button type="submit" disabled={busy} className={BUTTON}>
          SUBMIT
        </button>
        {error ? (
          <p className="text-sm text-[#ff4d4d]" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </div>
  );
}

function Dossier({
  view,
  letter,
  phrase,
  burnCount,
  busy,
  onAccept,
  onBurn,
}: Readonly<{
  view: "reading" | "accepted" | "burning";
  letter: string;
  phrase: string;
  burnCount: number;
  busy: boolean;
  onAccept: () => Promise<void>;
  onBurn: () => void;
}>) {
  const [typed, setTyped] = useState(() =>
    prefersReducedMotion() ? letter.length : 0,
  );
  const doneTyping = typed >= letter.length;

  // Type the letter out.
  useEffect(() => {
    if (doneTyping) return undefined;
    const id = window.setTimeout(() => {
      setTyped((n) => n + 1);
    }, TYPE_MS);
    return () => {
      window.clearTimeout(id);
    };
  }, [typed, doneTyping]);

  return (
    <div className="space-y-6">
      <p className="dd-granted dd-glow tracking-[0.3em]">ACCESS GRANTED</p>
      {view === "burning" ? (
        <p className="text-center text-sm tracking-[0.2em] text-[#ff4d4d]">
          THIS MESSAGE WILL SELF-DESTRUCT IN {burnCount}
        </p>
      ) : null}
      <article
        className={`dd-dossier ${view === "burning" ? "dd-ash" : ""} rounded-sm px-5 pt-14 pb-8 sm:px-10`}
      >
        <span className="dd-classified" aria-hidden="true">
          CLASSIFIED
        </span>
        <p className="sr-only">{letter}</p>
        <p
          aria-hidden="true"
          className="text-[15px] leading-relaxed whitespace-pre-wrap"
        >
          {letter.slice(0, typed)}
        </p>
        {view === "reading" ? null : (
          <div className="mt-10 space-y-6 text-center">
            <span className="dd-stamp">MISSION ACCEPTED</span>
            <p className="text-xl font-bold tracking-wide sm:text-2xl">
              {phrase}
            </p>
          </div>
        )}
      </article>

      <div className="flex flex-wrap gap-3">
        {view === "reading" && !doneTyping ? (
          <button
            type="button"
            onClick={() => {
              setTyped(letter.length);
            }}
            className="border border-current px-4 py-2 text-xs tracking-[0.3em] opacity-70 hover:opacity-100"
          >
            SKIP
          </button>
        ) : null}
        {view === "reading" && doneTyping ? (
          <button
            type="button"
            onClick={() => {
              void onAccept();
            }}
            disabled={busy}
            className={BUTTON}
          >
            ACCEPT MISSION
          </button>
        ) : null}
        {view === "accepted" ? (
          <button
            type="button"
            onClick={onBurn}
            className="border border-[#ff4d4d] px-6 py-3 tracking-[0.3em] text-[#ff4d4d] hover:bg-[#ff4d4d] hover:text-black"
          >
            BURN AFTER READING
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Gone({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="dd-glow max-w-md text-lg leading-relaxed">{children}</p>;
}
