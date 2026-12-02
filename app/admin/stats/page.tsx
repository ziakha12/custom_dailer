import Link from "next/link";
import { FilterBar, Table, Title, card } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { agentList, calls, messages } from "@/lib/db";
import { pageLink, parseFilters, type SP } from "@/lib/filters";
import { match } from "@/lib/query";
import { fmtDuration, TZ } from "@/lib/format";

const count = (cond: object) => ({ $sum: { $cond: [cond, 1, 0] } });
const answered = { $ne: ["$answeredAt", null] };

const METRICS = {
  total: { $sum: 1 },
  outbound: count({ $eq: ["$direction", "outbound"] }),
  inbound: count({ $eq: ["$direction", "inbound"] }),
  answered: count(answered),
  unanswered: count({ $and: [{ $eq: ["$answeredAt", null] }, { $ne: ["$endedAt", null] }] }),
  missed: count({ $eq: ["$status", "missed"] }),
  talk: { $sum: "$durationSeconds" },
  average: { $avg: { $cond: [answered, "$durationSeconds", null] } },
};

type Metrics = { total: number; outbound: number; inbound: number; answered: number; unanswered: number; missed: number; talk: number; average: number | null };
const ZERO: Metrics = { total: 0, outbound: 0, inbound: 0, answered: 0, unanswered: 0, missed: 0, talk: 0, average: 0 };

const group = (filter: object, by: unknown) =>
  calls().aggregate<Metrics & { _id: unknown }>([{ $match: filter }, { $group: { _id: by, ...METRICS } }]).toArray();

const rate = (a: number, t: number) => (t ? `${Math.round((a / t) * 100)}%` : "—");

export default async function Stats({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const f = parseFilters(await searchParams);
  const filter = match(f, "startedAt");
  const format = f.group === "day" ? "%Y-%m-%d" : "%Y-%m";
  const [agents, totals, byAgent, byPeriod, smsRows] = await Promise.all([
    agentList(),
    group(filter, null),
    group(filter, "$agentId"),
    group(filter, { $dateToString: { format, date: "$startedAt", timezone: TZ } }),
    messages().aggregate<{ _id: { agent: unknown; direction: string }; n: number }>([
      { $match: match(f, "createdAt") },
      { $group: { _id: { agent: "$agentId", direction: "$direction" }, n: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const total = totals[0] ?? ZERO;
  const periods = byPeriod.map((p) => ({ ...p, period: String(p._id) })).sort((a, b) => b.period.localeCompare(a.period));
  const sms = { sent: 0, received: 0 };
  const smsBy = new Map<string, number>();
  for (const r of smsRows) {
    sms[r._id.direction === "outbound" ? "sent" : "received"] += r.n;
    const id = r._id.agent ? String(r._id.agent) : "";
    smsBy.set(id, (smsBy.get(id) ?? 0) + r.n);
  }
  const names = new Map(agents.map((a) => [a.id, a.name]));
  const calledBy = new Map<string, Metrics>(byAgent.map((r) => [r._id ? String(r._id) : "", r]));
  // include agents who only sent or received SMS
  const perAgent = [...new Set([...calledBy.keys(), ...smsBy.keys()])]
    .map((id) => ({ ...(calledBy.get(id) ?? ZERO), agentId: id, name: names.get(id) ?? "Unassigned" }))
    .sort((a, b) => b.talk - a.talk);
  const peak = Math.max(1, ...periods.map((p) => p.total));
  const tiles: [string, string | number][] = [
    ["Total calls", total.total], ["Outbound", total.outbound], ["Inbound", total.inbound],
    ["Answered", total.answered], ["Unanswered", total.unanswered], ["Missed (inbound)", total.missed],
    ["Answer rate", rate(total.answered, total.answered + total.unanswered)],
    ["Total talk time", fmtDuration(total.talk)], ["Average duration", fmtDuration(total.average ?? 0)],
    ["SMS sent", sms.sent], ["SMS received", sms.received],
  ];
  return (
    <>
      <Title note={`Days and months are based on ${TZ}`}>Stats</Title>
      <FilterBar f={f} agents={agents} show={["direction", "group"]} />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className={card}>
            <p className="text-xs text-slate-500">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>
      {f.direction && <p className="mb-3 text-xs text-slate-500">The direction filter also applies to SMS.</p>}

      <h2 className="mb-2 font-semibold">Stats per agent</h2>
      <Table
        head={["Agent", "Calls", "Out", "In", "Answered", "No answer", "Missed", "Answer rate", "Talk time", "Average", "SMS", "Logs"]}
        rows={perAgent.map((a) => [
          a.name, a.total, a.outbound, a.inbound, a.answered, a.unanswered, a.missed,
          rate(a.answered, a.answered + a.unanswered), fmtDuration(a.talk), fmtDuration(a.average ?? 0), smsBy.get(a.agentId) ?? 0,
          a.agentId ? <Link key="l" className="text-indigo-600 underline" href={`/admin/logs${pageLink({ ...f, agent: a.agentId }, 1)}`}>View</Link> : "",
        ])}
      />

      <h2 className="mb-2 mt-6 font-semibold">{f.group === "day" ? "By day" : "By month"}</h2>
      <Table
        head={[f.group === "day" ? "Day" : "Month", "Calls", "", "Out", "In", "Answered", "Talk time"]}
        rows={periods.map((p) => [
          p.period, p.total,
          <div key="b" className="h-2 w-40 rounded bg-slate-100"><div className="h-2 rounded bg-indigo-500" style={{ width: `${(p.total / peak) * 100}%` }} /></div>,
          p.outbound, p.inbound, p.answered, fmtDuration(p.talk),
        ])}
      />
    </>
  );
}
