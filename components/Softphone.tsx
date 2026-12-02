"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import Dialpad, { touch, useLongPress } from "./Dialpad";
import { BackspaceIcon, GridIcon, MicIcon, PauseIcon, PhoneIcon } from "./Icons";
import { button, card, ghost, input } from "./ui";

export async function api(url: string, method = "GET", body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Request failed");
  return json;
}

const END = ["hangup", "destroy", "purge"];

export default function Softphone({ numbers }: { numbers: string[] }) {
  const client = useRef<any>(null);
  const call = useRef<any>(null);
  const callRow = useRef<string | null>(null);
  const [status, setStatus] = useState<"offline" | "connecting" | "online">("offline");
  const [state, setState] = useState("");
  const [incoming, setIncoming] = useState(false);
  const [peer, setPeer] = useState("");
  const [to, setTo] = useState("");
  const [from, setFrom] = useState(numbers[0] ?? "");
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [dialing, setDialing] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [sent, setSent] = useState("");
  const path = usePathname();
  const press = useLongPress();
  const audio = useRef<AudioContext | null>(null);

  const heartbeat = (presence: string) => api("/api/agent/status", "POST", { presence }).catch(() => {});

  const clearCall = () => {
    call.current = null;
    callRow.current = null;
    setState(""); setIncoming(false); setPeer(""); setMuted(false); setHeld(false); setSeconds(0); setShowKeys(false); setSent("");
    window.dispatchEvent(new Event("calls-changed"));
  };

  const disconnect = useCallback(() => {
    client.current?.disconnect();
    client.current = null;
    call.current = null;
    setStatus("offline"); setState(""); setIncoming(false);
    heartbeat("offline");
  }, []);

  async function connect() {
    setError(""); setStatus("connecting");
    // must happen directly inside the click, or the browser keeps the ringtone muted
    audio.current ??= new AudioContext();
    audio.current.resume().catch(() => {});
    if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
    try {
      // ask for microphone permission up front
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      const { token } = await api("/api/agent/token", "POST");
      const { TelnyxRTC } = await import("@telnyx/webrtc");
      const c: any = new TelnyxRTC({ login_token: token });
      c.remoteElement = "remote-audio";
      c.on("telnyx.ready", () => { setStatus("online"); setError(""); heartbeat("online"); });
      c.on("telnyx.error", (e: any) => setError(e?.error?.message || e?.message || "Telnyx error"));
      c.on("telnyx.socket.close", () => { if (client.current === c) { setStatus("connecting"); heartbeat("offline"); } });
      c.on("telnyx.notification", (n: any) => {
        if (n.type === "userMediaError") return setError("Microphone not found or permission denied");
        if (n.type !== "callUpdate" || !n.call) return;
        const x = n.call;
        if (call.current && call.current.id !== x.id) {
          if (x.state === "ringing" && x.direction === "inbound") x.hangup(); // already on a call
          return;
        }
        if (END.includes(x.state)) {
          if (call.current) clearCall();
          return;
        }
        call.current = x;
        setState(x.state);
        const isIncoming = x.direction === "inbound" && x.state === "ringing";
        setIncoming(isIncoming);
        if (isIncoming) {
          const header = x.options?.customHeaders?.find((h: any) => h.name?.toLowerCase() === "x-caller")?.value;
          setPeer(header || x.options?.remoteCallerNumber || "Unknown");
        }
      });
      client.current = c;
      c.connect();
    } catch (e: any) {
      setError(e.name === "NotAllowedError" ? "Please allow microphone access" : e.message);
      setStatus("offline");
    }
  }

    // go online automatically when the agent opens the app
    const started = useRef(false);
    useEffect(() => {
      if (started.current) return;
      started.current = true;
      connect();
      // browsers keep sound muted until the first tap or click, so unlock it then
      const unlock = () => audio.current?.resume().catch(() => {});
      window.addEventListener("pointerdown", unlock, { once: true });
      return () => window.removeEventListener("pointerdown", unlock);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);


  useEffect(() => {
    if (status !== "online") return;
    const t = setInterval(() => heartbeat("online"), 30_000);
    return () => clearInterval(t);
  }, [status]);

  useEffect(() => {
    if (state !== "active" && state !== "held") return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  // incoming call: ringtone, vibration and a flashing tab title
  useEffect(() => {
    if (!incoming) return;
    const title = document.title;
    let flash = false;
    const ring = () => {
      const ctx = audio.current;
      if (ctx) {
        ctx.resume().catch(() => {});
        for (const [freq, at] of [[880, 0], [660, 0.25], [880, 0.5], [660, 0.75]]) {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.frequency.value = freq; g.gain.value = 0.25;
          o.connect(g).connect(ctx.destination);
          o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.2);
        }
      }
      navigator.vibrate?.([400, 200, 400]);
    };
    const blink = () => { flash = !flash; document.title = flash ? "📞 Incoming call" : title; };
    ring();
    const t1 = setInterval(ring, 2000), t2 = setInterval(blink, 700);
    return () => { clearInterval(t1); clearInterval(t2); document.title = title; navigator.vibrate?.(0); };
  }, [incoming]);

  // desktop notification, so a call is noticed from another tab or app
  useEffect(() => {
    if (!incoming || !peer || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const note = new Notification("Incoming call", { body: peer, requireInteraction: true });
      note.onclick = () => { window.focus(); note.close(); };
      return () => note.close();
    } catch { /* some mobile browsers do not allow this */ }
  }, [incoming, peer]);

  useEffect(() => {
    const fill = (e: Event) => setTo((e as CustomEvent<string>).detail);
    const leave = () => navigator.sendBeacon("/api/agent/status", new Blob([JSON.stringify({ presence: "offline" })], { type: "application/json" }));
    window.addEventListener("dial-number", fill);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("dial-number", fill);
      window.removeEventListener("pagehide", leave);
      disconnect();
    };
  }, [disconnect]);

  async function dial() {
    if (dialing || call.current) return;
    setError(""); setDialing(true);
    try {
      const row = await api("/api/agent/calls", "POST", { from, to });
      callRow.current = row.id;
      setPeer(row.to);
      try {
        call.current = client.current.newCall({
          destinationNumber: row.to,
          callerNumber: row.from,
          audio: true,
          clientState: btoa(row.id),
          customHeaders: [{ name: "X-Call-Id", value: row.id }],
        });
        setState("requesting");
      } catch (e) {
        await api("/api/agent/calls", "PATCH", { id: row.id });
        throw e;
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setDialing(false);
    }
  }

  function onKey(k: string) {
    if (state) {
      if (state === "active") { call.current?.dtmf(k); setSent((v) => (v + k).slice(-20)); }
    } else setTo((v) => v + k);
  }

  const erase = () => setTo((v) => v.slice(0, -1));
  const inCall = state === "active" || state === "held";
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const round = `${touch} flex h-[72px] w-[72px] items-center justify-center rounded-full text-white shadow-md transition active:scale-90 disabled:opacity-40 disabled:active:scale-100`;
  const toggle = (on: boolean) => `${touch} flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-full text-[10px] font-medium transition active:scale-90 ${on ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700"}`;

  // on mobile, hide the dialpad on other pages (always visible during a call)
  const hidden = path !== "/agent" && !state ? "hidden md:flex" : "flex";

  return (
    <section className={`${card} ${hidden} mx-auto w-full max-w-sm flex-col gap-4 rounded-3xl p-5 shadow-sm`}>
      <audio id="remote-audio" autoPlay />
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-medium capitalize">
          <span className={`h-2.5 w-2.5 rounded-full ${status === "online" ? "bg-green-500" : status === "connecting" ? "bg-amber-400" : "bg-slate-300"}`} />
          {status}
        </span>

        {status === "offline" && <button onClick={connect} className={button}>Reconnect</button>}
        {/* {status === "offline"
          ? <button onClick={connect} className={button}>Go online</button>
          : <button onClick={disconnect} disabled={!!state} className={ghost}>Offline</button>} */}
      </div>
      {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}

      {state ? (
        <div className="py-3 text-center">
          <p className="break-all text-2xl font-semibold">{peer}</p>
          <p className="mt-1 tabular-nums text-slate-500">
            {incoming ? "Incoming call..." : inCall ? (held ? `On hold · ${clock}` : clock) : "Calling..."}
          </p>
          <p className="mt-1 h-5 break-all font-mono text-sm text-slate-600">{sent}</p>
          <p className="text-xs text-slate-400">Calls are recorded</p>
        </div>
      ) : (
        <>
          <label className="flex items-center justify-center gap-2 text-xs text-slate-500">Caller ID
            <select value={from} onChange={(e) => setFrom(e.target.value)} className={`${input} rounded-full py-1.5`}>
              {numbers.map((n) => <option key={n}>{n}</option>)}
              {!numbers.length && <option value="">No number assigned</option>}
            </select>
          </label>
          {/* inputMode none: no mobile keyboard; paste and physical keyboards still work */}
          <input
            value={to} inputMode="none" aria-label="Number" placeholder="Enter a number"
            onChange={(e) => setTo(e.target.value.replace(/[^\d+*#]/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && status === "online" && to && dial()}
            className={`h-12 w-full min-w-0 bg-transparent text-center font-light tracking-wide placeholder:text-base placeholder:text-slate-400 focus:outline-none ${to.length > 14 ? "text-2xl" : "text-3xl"}`}
          />
        </>
      )}

      {(!state || (showKeys && inCall)) && (
        <Dialpad onKey={onKey} onPlus={state ? undefined : () => setTo((v) => (v ? v : "+"))} />
      )}

      {incoming ? (
        <div role="alertdialog" aria-label="Incoming call" className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-slate-900 px-6 py-16 text-white">
          <div className="text-center">
            <p className="animate-pulse text-sm uppercase tracking-widest text-slate-300">Incoming call</p>
            <p className="mt-4 break-all text-4xl font-semibold">{peer}</p>
          </div>
          <div className="flex w-full max-w-xs justify-between">
            <div className="flex flex-col items-center gap-2 text-sm">
              <button aria-label="Reject" onClick={() => call.current?.hangup()} className={`${round} bg-red-600`}><PhoneIcon className="h-8 w-8 rotate-[135deg]" /></button>
              Decline
            </div>
            <div className="flex flex-col items-center gap-2 text-sm">
              <button aria-label="Answer" onClick={() => call.current?.answer()} className={`${round} bg-green-600 ring-4 ring-green-400/50`}><PhoneIcon className="h-8 w-8" /></button>
              Accept
            </div>
          </div>
        </div>
      ) : state ? (
        <>
          <div className="flex justify-center gap-5">
            <button aria-pressed={muted} onClick={() => { muted ? call.current?.unmuteAudio() : call.current?.muteAudio(); setMuted(!muted); }} className={toggle(muted)}>
              <MicIcon off={muted} className="h-5 w-5" />Mute
            </button>
            <button aria-pressed={showKeys} disabled={!inCall} onClick={() => setShowKeys(!showKeys)} className={`${toggle(showKeys)} disabled:opacity-40`}>
              <GridIcon className="h-5 w-5" />Keypad
            </button>
            <button aria-pressed={held} disabled={!inCall} onClick={() => { held ? call.current?.unhold() : call.current?.hold(); setHeld(!held); }} className={`${toggle(held)} disabled:opacity-40`}>
              <PauseIcon className="h-5 w-5" />Hold
            </button>
          </div>
          <div className="flex justify-center">
            <button aria-label="Hang up" onClick={() => call.current?.hangup()} className={`${round} bg-red-600`}><PhoneIcon className="h-8 w-8 rotate-[135deg]" /></button>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-3 items-center justify-items-center">
          <span />
          <button aria-label="Call" onClick={dial} disabled={status !== "online" || !to || !from || dialing} className={`${round} bg-green-600`}>
            <PhoneIcon className="h-8 w-8" />
          </button>
          {to ? (
            <button aria-label="Delete" {...press(erase, () => setTo(""))} className={`${touch} flex h-14 w-14 items-center justify-center rounded-full text-slate-500 active:scale-90 active:bg-slate-100`}>
              <BackspaceIcon className="h-7 w-7" />
            </button>
          ) : <span />}
        </div>
      )}
    </section>
  );
}
