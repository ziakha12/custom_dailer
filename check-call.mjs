import { MongoClient } from "mongodb";
const e = process.env, m = new MongoClient(e.MONGODB_URI), db = m.db(e.MONGODB_DB || "dialer");
const tail = (v) => (v ? String(v).slice(-6) : "-");
const hide = (v) => String(v ?? "-").replace(/\+?\d{9,}/g, "[number]");
const events = await db.collection("webhookEvents").find().sort({ receivedAt: -1 }).limit(30).toArray();
for (const ev of events.reverse()) {
  const p = ev.payload?.payload ?? {};
  let st = "-";
  try { st = JSON.parse(Buffer.from(p.client_state, "base64").toString()).leg ?? "-"; } catch {}
  const conn = !p.connection_id ? "-" : p.connection_id === e.TELNYX_VOICE_APP_ID ? "voiceapp" : p.connection_id === e.TELNYX_CREDENTIAL_CONNECTION_ID ? "sip" : "other";
  console.log(ev.receivedAt.toISOString().slice(11, 23), ev.eventType, `leg=${tail(p.call_control_id)} state_leg=${st} dir=${p.direction ?? "-"} state=${p.state ?? "-"} conn=${conn} cause=${p.hangup_cause ?? "-"} sip=${p.sip_hangup_cause ?? "-"} by=${p.hangup_source ?? "-"} ok=${ev.processed}${ev.error ? " ERROR: " + hide(ev.error) : ""}`);
}
console.log("--- calls ---");
for (const c of await db.collection("calls").find().sort({ startedAt: -1 }).limit(4).toArray())
  console.log(c.startedAt.toISOString().slice(11, 19), c.direction, c.status, `agentLeg=${tail(c.agentLegId)} callerLeg=${tail(c.peerLegId)} answered=${c.answeredAt ? c.answeredAt.toISOString().slice(11, 19) : "-"} reason=${hide(c.hangupCause)}`);
await m.close();