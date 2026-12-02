import Link from "next/link";
import type { Filters } from "@/lib/filters";
import { pageLink, RANGES } from "@/lib/filters";
import { TZ } from "@/lib/format";

export const input = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none";
export const button = "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-40";
export const ghost = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100";
export const card = "rounded-xl border border-slate-200 bg-white p-4";

export const Title = ({ children, note }: { children: React.ReactNode; note?: string }) => (
  <div className="mb-4">
    <h1 className="text-xl font-semibold">{children}</h1>
    {note && <p className="text-sm text-slate-500">{note}</p>}
  </div>
);

export function Table({ head, rows, empty = "No records found" }: { head: string[]; rows: React.ReactNode[][]; empty?: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-100 text-xs uppercase text-slate-500">
          <tr>{head.map((h) => <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              {r.map((c, j) => <td key={j} className="whitespace-nowrap px-3 py-2">{c}</td>)}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={head.length} className="px-3 py-8 text-center text-slate-400">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

const colors: Record<string, string> = {
  completed: "bg-green-100 text-green-700", saved: "bg-green-100 text-green-700", delivered: "bg-green-100 text-green-700",
  received: "bg-green-100 text-green-700", online: "bg-green-100 text-green-700",
  missed: "bg-red-100 text-red-700", failed: "bg-red-100 text-red-700", sending_failed: "bg-red-100 text-red-700",
  delivery_failed: "bg-red-100 text-red-700",
};

export const Badge = ({ value }: { value: string }) => (
  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${colors[value] ?? "bg-slate-100 text-slate-600"}`}>
    {value.replaceAll("_", " ")}
  </span>
);

export function FilterBar({ f, agents, show = [] }: { f: Filters; agents: { id: string; name: string }[]; show?: ("direction" | "group" | "search")[] }) {
  const field = (label: string, el: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-xs text-slate-500">{label}{el}</label>
  );
  return (
    <form method="get" className={`${card} mb-4 flex flex-wrap items-end gap-3`}>
      {field("Period", <select name="range" defaultValue={f.range} key={f.range} className={input}>
        {Object.entries(RANGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>)}
      {field("Month", <input type="month" name="month" defaultValue={f.month} className={input} />)}
      {field("From (custom)", <input type="date" name="from" defaultValue={f.from} key={f.from} className={input} />)}
      {field("To (custom)", <input type="date" name="to" defaultValue={f.to} key={f.to} className={input} />)}
      {field("Agent", <select name="agent" defaultValue={f.agent} key={"a" + f.agent} className={input}>
        <option value="">All agents</option>
        {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>)}
      {show.includes("direction") && field("Direction", <select name="direction" defaultValue={f.direction} className={input}>
        <option value="">Both</option><option value="outbound">Outbound</option><option value="inbound">Inbound</option>
      </select>)}
      {show.includes("group") && field("Group", <select name="group" defaultValue={f.group} className={input}>
        <option value="day">By day</option><option value="month">By month</option>
      </select>)}
      {show.includes("search") && field("Number search", <input name="search" defaultValue={f.search} placeholder="+1555..." className={input} />)}
      <button className={button}>Apply filters</button>
      <p className="w-full text-xs text-slate-400">Showing {f.from} to {f.to} ({TZ})</p>
    </form>
  );
}

export function Pager({ f, total, size }: { f: Filters; total: number; size: number }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
      <span>{total} records · page {f.page} / {pages}</span>
      <span className="flex gap-2">
        {f.page > 1 && <Link className={ghost} href={pageLink(f, f.page - 1)}>Previous</Link>}
        {f.page < pages && <Link className={ghost} href={pageLink(f, f.page + 1)}>Next</Link>}
      </span>
    </div>
  );
}
