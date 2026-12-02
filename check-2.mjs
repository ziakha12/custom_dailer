// Read-only: shows why recordings are not saved and why SMS is not arriving
import { MongoClient } from "mongodb";
const e = process.env, m = new MongoClient(e.MONGODB_URI), db = m.db(e.MONGODB_DB || "dialer");
const hide = (v) => String(v ?? "-").replace(/https?:\/\/[^\s"]+/g, (u) => { try { return new URL(u).origin + "/..."; } catch { return "[url]"; } }).replace(/\+?\d{9,}/g, (n) => "[..." + n.slice(-4) + "]");
const host = (u) => { try { return new URL(u).host; } catch { return "-"; } };
async function get(path) {
  const r = await fetch((e.TELNYX_API_BASE || "https://api.telnyx.com/v2") + path, { headers: { Authorization: `Bearer ${e.TELNYX_API_KEY}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Telnyx ${r.status}: ${j.errors?.[0]?.detail || j.errors?.[0]?.title || ""}`);
  return j;
}
const attempt = async (label, fn) => { try { await fn(); } catch (x) { console.log(label, "ERROR:", hide(x.message), x.cause ? hide(x.cause.message) : ""); } };

console.log("=== RECORDINGS (our database)");
for (const r of await db.collection("recordings").find().sort({ _id: -1 }).limit(5).toArray())
  console.log(`status=${r.status} size=${r.sizeBytes ?? "-"} id=${String(r.telnyxRecordingId).slice(0, 60)} link=${host(r.sourceUrl)} error=${hide(r.error)}`);

console.log("=== RECORDING WEBHOOKS");
const evs = await db.collection("webhookEvents").find({ eventType: /^call\.recording/ }).sort({ receivedAt: -1 }).limit(3).toArray();
if (!evs.length) console.log("none");
for (const ev of evs) {
  const p = ev.payload?.payload ?? {};
  console.log(ev.eventType, "ok=" + ev.processed, "error=" + hide(ev.error));
  console.log("  fields:", Object.keys(p).join(","));
  console.log("  recording_urls:", Object.keys(p.recording_urls ?? {}).join(",") || "-", "host:", host(p.recording_urls?.mp3), "reason:", hide(p.reason));
}

console.log("=== RECORDINGS (Telnyx account)");
await attempt("list", async () => {
  for (const r of (await get("/recordings?page[size]=3")).data ?? [])
    console.log(`id=${r.id} leg=${r.call_leg_id} status=${r.status} download=${Object.keys(r.download_urls ?? {}).join(",") || "-"} host=${host(r.download_urls?.mp3)}`);
});

console.log("=== MESSAGING PROFILE");
await attempt("profile", async () => {
  const d = (await get(`/messaging_profiles/${e.TELNYX_MESSAGING_PROFILE_ID}`)).data;
  console.log(`enabled=${d.enabled} webhook_url=${d.webhook_url || "EMPTY"} version=${d.webhook_api_version}`);
});
for (const n of await db.collection("numbers").find({ agentId: { $ne: null } }).limit(10).toArray())
  await attempt(hide(n.number), async () => {
    const d = (await get(`/messaging_phone_numbers/${encodeURIComponent(n.number)}`)).data;
    console.log(`${hide(n.number)} on_this_profile=${d.messaging_profile_id === e.TELNYX_MESSAGING_PROFILE_ID} has_profile=${!!d.messaging_profile_id} type=${d.type ?? "-"} country=${d.country_code ?? "-"}`);
  });

console.log("=== MESSAGE WEBHOOKS");
const msgs = await db.collection("webhookEvents").find({ eventType: /^message\./ }).sort({ receivedAt: -1 }).limit(8).toArray();
if (!msgs.length) console.log("none");
for (const ev of msgs) {
  const p = ev.payload?.payload ?? {};
  console.log(ev.eventType, `from=${hide(p.from?.phone_number)} to=${hide(p.to?.[0]?.phone_number)} status=${p.to?.[0]?.status ?? "-"} ok=${ev.processed} error=${hide(ev.error ?? p.errors?.[0]?.detail)}`);
}
console.log("=== MESSAGES (our database)");
for (const x of await db.collection("messages").find().sort({ createdAt: -1 }).limit(6).toArray())
  console.log(`${x.direction} status=${x.status} from=${hide(x.fromNumber)} to=${hide(x.toNumber)} error=${hide(x.error)}`);
await m.close();