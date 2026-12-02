"use client";
import { useEffect, useState } from "react";
import { api } from "@/components/Softphone";
import { Badge, Title, card, ghost } from "@/components/ui";

export default function RecentCalls() {
  const [calls, setCalls] = useState<any[]>([]);
  useEffect(() => {
    const load = () => api("/api/agent/calls").then((r) => setCalls(r.calls)).catch(() => {});
    load();
    const t = setInterval(load, 10_000);
    window.addEventListener("calls-changed", load);
    return () => { clearInterval(t); window.removeEventListener("calls-changed", load); };
  }, []);
  return (
    <>
      <Title>Recent Calls</Title>
      <ul className="flex flex-col gap-2">
        {calls.map((c) => {
          const other = c.direction === "outbound" ? c.toNumber : c.fromNumber;
          return (
            <li key={c._id} className={`${card} flex flex-wrap items-center gap-3 py-2`}>
              <span className="font-medium">{other}</span>
              <span className="text-xs text-slate-500">{c.direction} · {new Date(c.startedAt).toLocaleString()}</span>
              <Badge value={c.status} />
              <button className={`${ghost} ml-auto`} onClick={() => { window.dispatchEvent(new CustomEvent("dial-number", { detail: other })); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Add to dialpad</button>
            </li>
          );
        })}
        {!calls.length && <li className="text-sm text-slate-400">No calls yet</li>}
      </ul>
    </>
  );
}
