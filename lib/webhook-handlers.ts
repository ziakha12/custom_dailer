import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { calls, messages, numbers, recordings, users, type CallDoc } from "./db";
import { isOnline } from "./presence";
import { notifyAgent } from "./push";
import { callAction, env, hangup, telnyx } from "./telnyx";
import { saveRecordingAudio } from "./recordings";

type State = { callId: string; leg: "agent" | "peer" };

export const encodeState = (s: State) => Buffer.from(JSON.stringify(s)).toString("base64");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeState(raw?: string): State | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(Buffer.from(raw, "base64").toString());
    return UUID.test(s.callId) ? s : null;
  } catch { return null; }
}

/** Find the call by client_state, otherwise by leg / session id */
async function findCall(p: any) {
  const state = decodeState(p.client_state);
  if (state) {
    const call = await calls().findOne({ _id: state.callId });
    if (call) return { call, leg: state.leg as State["leg"] | null };
  }
  // never query with an empty value, or documents holding null would match
  const legId: string | undefined = p.call_control_id || undefined;
  const byLeg = legId ? await calls().findOne({ $or: [{ agentLegId: legId }, { peerLegId: legId }, { sipLegId: legId }] }) : null;
  const call = byLeg ?? (p.call_session_id ? await calls().findOne({ callSessionId: String(p.call_session_id) }) : null);
  if (!call) return null;
  const leg: State["leg"] | null = !legId ? null : call.agentLegId === legId || call.sipLegId === legId ? "agent" : call.peerLegId === legId ? "peer" : null;
  return { call, leg };
}

/** A parked call coming from the agent's browser */
async function outboundParked(p: any) {
  // the browser sends callId, but from/to always come from the database
  const header = p.custom_headers?.find((h: any) => (h.name ?? h.header_name)?.toLowerCase() === "x-call-id")?.value;
  const callId = [p.client_state && Buffer.from(p.client_state, "base64").toString(), header].find((v) => v && UUID.test(v));
  const pending = callId ? await calls().findOne({ _id: callId, direction: "outbound" }) : null;
  const allowed = !!pending?.agentId
    && !!(await users().findOne({ _id: pending.agentId, active: true }))
    && !!(await numbers().findOne({ number: pending.fromNumber, agentId: pending.agentId }));
  // single atomic update: a prepared call can claim only one parked leg
  const call = pending && allowed
    ? await calls().findOneAndUpdate(
        {
          _id: pending._id, status: { $in: ["initiating", "dialing"] }, agentLegId: { $in: [null, p.call_control_id] },
          startedAt: { $gt: new Date(Date.now() - 120_000) },
        },
        { $set: { agentLegId: p.call_control_id, callSessionId: p.call_session_id ?? null, status: "dialing" } },
        { returnDocument: "after" },
      )
    : null;
  if (!call) return hangup(p.call_control_id);

  try {
    const res = await telnyx("/calls", "POST", {
      connection_id: env("TELNYX_VOICE_APP_ID"),
      to: call.toNumber,
      from: call.fromNumber,
      link_to: p.call_control_id,
      bridge_on_answer: true,
      record: "record-from-answer",
      record_channels: "dual",
      record_format: "mp3",
      timeout_secs: 45,
      client_state: encodeState({ callId: call._id, leg: "peer" }),
      command_id: `dial-${call._id}`,
    });
    const peer = res?.data?.call_control_id;
    if (peer) {
      const row = await setLeg(call._id, "peerLegId", peer);
      if (row?.endedAt) await hangup(peer); // the agent hung up in the meantime
    }
  } catch (e: any) {
    await calls().updateOne({ _id: call._id }, { $set: { status: "failed", hangupCause: String(e.message).slice(0, 300), endedAt: new Date() } });
    await hangup(p.call_control_id);
  }
}

/** Write a leg ID only if none is stored yet */
const setLeg = (callId: string, field: "agentLegId" | "peerLegId", legId: string) =>
  calls().findOneAndUpdate({ _id: callId }, [{ $set: { [field]: { $ifNull: [`$${field}`, { $literal: legId }] } } }], { returnDocument: "after" });

async function inboundNew(p: any) {
  const number = await numbers().findOne({ number: String(p.to) });
  if (!number) return; // not one of our numbers
  const agent = number.agentId ? await users().findOne({ _id: number.agentId, active: true }) : null;
  const online = isOnline(agent);
  const fresh: Omit<CallDoc, "inboundLegId"> = {
    _id: randomUUID(), agentId: agent?._id ?? null, direction: "inbound", fromNumber: String(p.from), toNumber: String(p.to),
    agentLegId: null, peerLegId: p.call_control_id, callSessionId: p.call_session_id ?? null, status: "ringing",
    hangupCause: null, startedAt: new Date(), answeredAt: null, endedAt: null, durationSeconds: 0,
  };
  // inboundLegId is unique: a redelivered webhook does not create a second call
  const call = (await calls().findOneAndUpdate(
    { inboundLegId: String(p.call_control_id) }, { $setOnInsert: fresh }, { upsert: true, returnDocument: "after" },
  ))!;
  if (!agent?.sipUsername || !online) {
    await calls().updateOne({ _id: call._id }, { $set: { status: "missed", hangupCause: agent ? "agent_offline" : "number_unassigned", endedAt: new Date() } });
    await notifyAgent(agent?._id, { title: "Missed call", body: String(p.from), tag: "call" }, 86400);
    return callAction(p.call_control_id, "reject", { cause: "USER_BUSY" });
  }
  if (call.endedAt) return;
  // alert the agent's device too, in case the dialer tab is in the background or closed
  void notifyAgent(agent._id, { title: "Incoming call", body: String(p.from), tag: "call", requireInteraction: true }, 30);
  await ringAgent(call, agent.sipUsername);
}

/** Ring the agent's browser. The caller is NOT answered yet, so they keep hearing ringing. */
async function ringAgent(call: CallDoc, sipUsername: string) {
  try {
    const res = await telnyx("/calls", "POST", {
      connection_id: env("TELNYX_VOICE_APP_ID"),
      to: `sip:${sipUsername}@sip.telnyx.com`,
      from: call.toNumber, // bridge_intent makes Telnyx replace this with the caller's number
      link_to: call.peerLegId,
      bridge_intent: true,
      custom_headers: [{ name: "X-Caller", value: call.fromNumber }, { name: "X-Call-Id", value: call._id }],
      timeout_secs: 30,
      client_state: encodeState({ callId: call._id, leg: "agent" }),
      command_id: `ring-${call._id}`,
    });
    const leg = res?.data?.call_control_id;
    if (leg) {
      const row = await setLeg(call._id, "agentLegId", leg);
      if (row?.endedAt) await hangup(leg); // the caller gave up in the meantime
    }
  } catch (e: any) {
    await calls().updateOne({ _id: call._id, endedAt: null }, { $set: { status: "missed", hangupCause: String(e.message).slice(0, 300), endedAt: new Date() } });
    await reject(call.peerLegId!);
  }
}

/**
 * When the agent's browser rings, Telnyx also reports that leg through the SIP Connection, with its own
 * ID and without our client_state. Accept and hang-up arrive on this leg, so link it to the ringing call.
 */
async function linkSipLeg(p: any) {
  const waiting = await calls().find({
    direction: "inbound", status: "ringing", endedAt: null, sipLegId: { $exists: false },
    startedAt: { $gt: new Date(Date.now() - 90_000) },
  }).sort({ startedAt: -1 }).toArray();
  if (!waiting.length) return;

  const header = p.custom_headers?.find((h: any) => (h.name ?? h.header_name)?.toLowerCase() === "x-call-id")?.value;
  let match = waiting.find((c) => c._id === header) ?? waiting.find((c) => !!p.call_session_id && c.callSessionId === p.call_session_id);
  if (!match) {
    const agents = await users().find({ _id: { $in: waiting.flatMap((c) => (c.agentId ? [c.agentId] : [])) } }).toArray();
    const target = agents.find((a) => a.sipUsername && String(p.to).includes(`${a.sipUsername}@`))
      ?? agents.find((a) => a.sipUsername && String(p.to) === a.sipUsername);
    if (target) match = waiting.find((c) => String(c.agentId) === String(target._id));
  }
  // only one call is ringing, so it cannot be any other
  if (!match && waiting.length === 1) match = waiting[0];
  if (!match) throw new Error("Could not tell which ringing call this agent leg belongs to");
  await calls().updateOne({ _id: match._id, sipLegId: { $exists: false } }, { $set: { sipLegId: String(p.call_control_id) } });
}

/** End a call that has not been answered yet */
const reject = (callControlId: string) =>
  callAction(callControlId, "reject", { cause: "USER_BUSY" }).catch(() => hangup(callControlId));

/** Seconds between two times (computed inside the database, atomically) */
const seconds = (end: unknown, start: unknown) => ({ $max: [0, { $toInt: { $round: [{ $divide: [{ $subtract: [end, start] }, 1000] }, 0] } }] });
const isNull = (field: string) => ({ $eq: [field, null] });

async function onAnswered(p: any, at: string) {
  const found = await findCall(p);
  if (!found?.leg) return;
  const { call, leg } = found;

  if (call.direction === "inbound" && leg === "peer") {
    // both sides are now answered: connect them, then start recording
    if (call.endedAt || !call.agentLegId) return;
    const client_state = encodeState({ callId: call._id, leg: "peer" });
    await callAction(p.call_control_id, "bridge", { call_control_id: call.agentLegId, client_state, command_id: `bridge-${call._id}` });
    await callAction(p.call_control_id, "record_start", { format: "mp3", channels: "dual", client_state, command_id: `record-${call._id}` });
    return;
  }
  if (call.direction === "inbound" && leg === "agent") {
    // the agent pressed Answer: only now answer the caller
    if (call.endedAt) return hangup(p.call_control_id);
    if (p.call_control_id !== call.sipLegId) await setLeg(call._id, "agentLegId", p.call_control_id);
    await callAction(call.peerLegId!, "answer", {
      client_state: encodeState({ callId: call._id, leg: "peer" }),
      command_id: `answer-${call._id}`,
    });
  }
  // talk time starts when the customer (outbound) or the agent (inbound) answers
  if ((call.direction === "outbound" && leg === "peer") || (call.direction === "inbound" && leg === "agent")) {
    const time = new Date(at);
    await calls().updateOne({ _id: call._id }, [{
      $set: {
        answeredAt: { $ifNull: ["$answeredAt", time] },
        status: { $cond: [isNull("$endedAt"), "answered", "completed"] },
        durationSeconds: { $cond: [isNull("$endedAt"), 0, seconds("$endedAt", time)] },
      },
    }]);
  }
}

async function onHangup(p: any, at: string) {
  const found = await findCall(p);
  if (!found?.leg) return;
  const { call, leg } = found;
  const time = new Date(at);
  const cause = String(p.hangup_cause ?? "");
  const unanswered =
    call.direction === "inbound" ? "missed"
    : ["user_busy", "busy"].includes(cause) ? "busy"
    : ["timeout", "no_answer"].includes(cause) ? "no_answer"
    : cause === "originator_cancel" || leg === "agent" ? "cancelled"
    : "failed";
  const ended = await calls().updateOne({ _id: call._id, endedAt: null }, [{
    $set: {
      endedAt: time,
      // the SIP code helps explain calls that never connected
      hangupCause: { $literal: cause ? cause + (cause !== "normal_clearing" && p.sip_hangup_cause ? ` (SIP ${p.sip_hangup_cause})` : "") : null },
      durationSeconds: { $cond: [isNull("$answeredAt"), 0, seconds(time, "$answeredAt")] },
      status: { $cond: [isNull("$answeredAt"), unanswered, "completed"] },
    },
  }]);
  const row = await calls().findOne({ _id: call._id });
  // the ringing alert is replaced by a missed-call alert
  if (ended.modifiedCount && row?.direction === "inbound" && row.status === "missed")
    await notifyAgent(row.agentId, { title: "Missed call", body: row.fromNumber, tag: "call" }, 86400);
  const other = leg === "agent" ? row?.peerLegId : row?.agentLegId;
  if (!other) return;
  // the agent declined or did not answer: the inbound caller was never answered
  if (row!.direction === "inbound" && leg === "agent" && !row!.answeredAt) await reject(other);
  else await hangup(other);
}

async function onRecording(p: any, later: (job: () => Promise<void>) => void) {
  // this app always records in MP3. A WAV-only recording is an extra one made by a Telnyx portal setting.
  const mp3 = p.recording_urls?.mp3 ?? p.public_recording_urls?.mp3;
  if (!mp3 && (p.recording_urls?.wav || p.format === "wav")) return;
  const found = await findCall(p);
  if (!found) throw new Error("No matching call for this recording");
  const { call } = found;
  const url = p.recording_urls?.mp3 ?? p.public_recording_urls?.mp3 ?? null;
  const telnyxRecordingId = String(p.recording_id ?? `${p.call_leg_id}-${p.recording_started_at}`);
  const durationSeconds = Math.max(0, Math.round((Date.parse(p.recording_ended_at) - Date.parse(p.recording_started_at)) / 1000) || 0);
  const rec = (await recordings().findOneAndUpdate(
    { telnyxRecordingId },
    {
      $set: { sourceUrl: url },
      $setOnInsert: {
        callId: call._id, durationSeconds, status: "pending", error: null, sizeBytes: null, fileId: null,
        agentId: call.agentId, direction: call.direction, fromNumber: call.fromNumber, toNumber: call.toNumber, startedAt: call.startedAt,
      },
    },
    { upsert: true, returnDocument: "after" },
  ))!;
  later(() => saveRecordingAudio(rec._id));
}

const FINAL = ["delivered", "delivery_failed", "sending_failed", "delivery_unconfirmed"];

async function onMessage(type: string, p: any) {
  if (type === "message.received") {
    for (const to of p.to ?? []) {
      const n = await numbers().findOne({ number: String(to.phone_number) });
      if (!n) continue;
      const saved = await messages().updateOne(
        { telnyxId: String(p.id) },
        {
          $setOnInsert: {
            _id: new ObjectId(), agentId: n.agentId, direction: "inbound", fromNumber: p.from.phone_number, toNumber: to.phone_number,
            body: p.text ?? "", media: p.media ?? [], status: "received", error: null, createdAt: new Date(),
          },
        },
        { upsert: true },
      );
      if (saved.upsertedCount && n.agentId)
        await notifyAgent(n.agentId, { title: `Message from ${p.from.phone_number}`, body: String(p.text || "Media message").slice(0, 120), tag: `msg-${p.from.phone_number}` }, 86400);
    }
    return;
  }
  const status = p.to?.[0]?.status;
  if (status) {
    // a late "sent" event must not overwrite a final status
    await messages().updateOne(
      { telnyxId: String(p.id), ...(type === "message.finalized" ? {} : { status: { $nin: FINAL } }) },
      { $set: { status, error: p.errors?.[0]?.detail ?? null } },
    );
  }
}

export async function handleEvent(type: string, p: any, at: string, later: (job: () => Promise<void>) => void) {
  if (type === "call.initiated") {
    const state = decodeState(p.client_state);
    if (state) {
      // a leg we created: save its ID so the other side can hang it up
      const row = await setLeg(state.callId, state.leg === "agent" ? "agentLegId" : "peerLegId", p.call_control_id);
      if (row?.endedAt) await hangup(p.call_control_id);
      return;
    }
    if (p.state === "parked" && p.connection_id === env("TELNYX_CREDENTIAL_CONNECTION_ID") && p.direction === "outgoing") return outboundParked(p);
    if (p.direction === "incoming" && p.connection_id === env("TELNYX_VOICE_APP_ID")) return inboundNew(p);
    if (p.direction === "incoming" && p.connection_id === env("TELNYX_CREDENTIAL_CONNECTION_ID")) return linkSipLeg(p);
    return;
  }
  if (type === "call.answered") return onAnswered(p, at);
  if (type === "call.hangup") return onHangup(p, at);
  if (type === "call.recording.saved") return onRecording(p, later);
  if (type.startsWith("message.")) return onMessage(type, p);
}
