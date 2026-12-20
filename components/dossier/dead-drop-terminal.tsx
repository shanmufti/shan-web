"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import {
  acceptDossier,
  burnDossier,
  openDossier,
  unlockDossier,
} from "@/lib/actions/dead-drops";
import type { DropState } from "@/lib/dead-drops";

import {
  armSound,
  playAlarmHit,
  playBoom,
  playCountdownBeep,
  startFire,
} from "./dead-drop-sound";
import "./dead-drop-terminal.css";

type View =
  | "sealed"
  | "open"
  | "reading"
  | "accepted"
  | "burning"
  | "exploding"
  | "burned"
  | "expired";

const TYPE_MS = 15;
const BURN_SECONDS = 5;
const EXPLOSION_MS = 1400;

/** Repeatable 0–1 noise, so the fire looks random but renders the same every time. */
function noise(i: number, salt: number): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const FLAMES = Array.from({ length: 18 }, (_, i) => ({
  id: `flame-${String(i)}`,
  x: `${String(-6 + i * 6 + noise(i, 1) * 4)}%`,
  w: `${String(9 + noise(i, 2) * 9)}vw`,
  h: `${String(22 + noise(i, 3) * 30)}vh`,
  d: `${String(0.35 + noise(i, 4) * 0.4)}s`,
  delay: `${String(-noise(i, 5))}s`,
}));

const EMBERS = Array.from({ length: 24 }, (_, i) => ({
  id: `ember-${String(i)}`,
  x: `${String(noise(i, 6) * 100)}%`,
  drift: `${String((noise(i, 7) - 0.5) * 160)}px`,
  d: `${String(1.6 + noise(i, 8) * 1.6)}s`,
  delay: `${String(noise(i, 9) * 2.5)}s`,
}));

const DEBRIS = Array.from({ length: 28 }, (_, i) => ({
  id: `debris-${String(i)}`,
  a: `${String(i * (360 / 28) + noise(i, 10) * 10)}deg`,
  dist: `${String(35 + noise(i, 11) * 30)}vmax`,
  s: `${String(4 + noise(i, 12) * 8)}px`,
  delay: `${String(noise(i, 13) * 0.12)}s`,
}));

/** Inline CSS custom properties for the particles. */
function vars(values: Record<string, string>): CSSProperties {
  return values;
}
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
  const exploded = useRef(false);
  const stopFire = useRef<(() => void) | null>(null);

  const clockRunning =
    view === "open" || view === "reading" || view === "accepted";

  function wipe() {
    setLetter("");
    setPhrase("");
    setPassphrase("");
  }

  /** Blows the dossier up, then runs `finish` once both the blast and `after` are done. */
  function explode(after: Promise<() => void>) {
    if (exploded.current) return;
    exploded.current = true;
    wipe();
    setView("exploding");
    stopFire.current?.();
    stopFire.current = null;
    playBoom();
    const blast = new Promise<void>((resolve) => {
      window.setTimeout(resolve, EXPLOSION_MS);
    });
    void Promise.all([after, blast]).then(([finish]) => {
      finish();
    });
  }

  function afterBurn(state: DropState | null): () => void {
    return () => {
      apply(state?.state === "destroyed" ? state : null);
    };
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

  // Tick the countdown; at zero, drop everything held in the browser, and
  // blow the dossier up if it's on screen.
  useEffect(() => {
    if (!clockRunning || !expiresAt) return undefined;
    const tick = () => {
      const left = Date.parse(expiresAt) - (Date.now() + skew);
      setRemaining(left);
      if (left > 0) return;
      if (view === "open") {
        wipe();
        setView("expired");
      } else {
        explode(
          Promise.resolve(() => {
            setView("expired");
          }),
        );
      }
    };
    const id = window.setInterval(tick, 250);
    return () => {
      window.clearInterval(id);
    };
    // explode/wipe only set state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clockRunning, expiresAt, skew, view]);

  // Self-destruct countdown, then destroy on the server.
  useEffect(() => {
    if (view !== "burning") return undefined;
    playCountdownBeep(burnCount);
    const id = window.setTimeout(() => {
      if (burnCount > 1) {
        setBurnCount(burnCount - 1);
        return;
      }
      const pass = passphrase;
      explode(burnDossier(token, pass).then(afterBurn));
    }, 1000);
    return () => {
      window.clearTimeout(id);
    };
    // apply/wipe only set state; passphrase is read once at the end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, burnCount, token]);

  // Put the fire out if the page goes away mid-burn.
  useEffect(() => {
    const fire = stopFire;
    return () => {
      fire.current?.();
    };
  }, []);

  async function onOpen() {
    armSound();
    setBusy(true);
    apply(await openDossier(token));
    setBusy(false);
  }

  async function onSubmit() {
    if (!passphrase.trim()) return;
    armSound();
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
    armSound();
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
    armSound();
    playAlarmHit();
    stopFire.current = startFire();
    setBurnCount(BURN_SECONDS);
    setView("burning");
  }

  const shaking = view === "burning" && burnCount <= 2;
  const quaking = view === "exploding";

  return (
    <div className="dd-screen">
      {view === "burned" || view === "expired" ? (
        <div className="dd-static" aria-hidden="true" />
      ) : null}
      {view === "burning" ? <Fire /> : null}
      {view === "burning" ? <SelfDestruct count={burnCount} /> : null}
      {view === "exploding" ? <Explosion /> : null}

      {/* Shake the content, not the scrolling screen, so the fixed fire,
          countdown and explosion stay on screen. */}
      <div
        className={`relative mx-auto flex min-h-full max-w-2xl flex-col px-5 py-6 sm:px-8 sm:py-10 ${shaking ? "dd-shake" : ""} ${quaking ? "dd-quake" : ""}`}
      >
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
  busy,
  onAccept,
  onBurn,
}: Readonly<{
  view: "reading" | "accepted" | "burning";
  letter: string;
  phrase: string;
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

/** The self-destruct countdown, big and centred over the flames. */
function SelfDestruct({ count }: Readonly<{ count: number }>) {
  return (
    <div className="dd-self-destruct" aria-live="assertive">
      <div className="dd-self-destruct-panel">
        <p className="text-sm tracking-[0.3em] sm:text-lg">
          THIS MESSAGE WILL SELF-DESTRUCT IN
        </p>
        <p key={count} className="dd-count">
          {count}
        </p>
      </div>
    </div>
  );
}

function Fire() {
  return (
    <div className="dd-fire" aria-hidden="true">
      {FLAMES.map((f) => (
        <span
          key={f.id}
          className="dd-flame"
          style={vars({
            "--x": f.x,
            "--w": f.w,
            "--h": f.h,
            "--d": f.d,
            "--delay": f.delay,
          })}
        />
      ))}
      {EMBERS.map((e) => (
        <span
          key={e.id}
          className="dd-ember"
          style={vars({
            "--x": e.x,
            "--drift": e.drift,
            "--d": e.d,
            "--delay": e.delay,
          })}
        />
      ))}
    </div>
  );
}

function Explosion() {
  return (
    <div className="dd-explosion" aria-hidden="true">
      <div className="dd-boom-flash" />
      <div className="dd-fireball" />
      <div className="dd-shockwave" />
      {DEBRIS.map((d) => (
        <span
          key={d.id}
          className="dd-debris"
          style={vars({
            "--a": d.a,
            "--dist": d.dist,
            "--s": d.s,
            "--delay": d.delay,
          })}
        />
      ))}
    </div>
  );
}

function Gone({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="dd-glow max-w-md text-lg leading-relaxed">{children}</p>;
}
