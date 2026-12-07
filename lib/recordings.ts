import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { ObjectId } from "mongodb";
import { audioBucket, recordings, type RecordingDoc } from "./db";
import { telnyx } from "./telnyx";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let indexed: Promise<void> | null = null;

/** One row per call. Keeps the saved file when a number-level recorder also delivered a copy. */
export function ensureOneRecordingPerCall() {
  indexed ??= collapseAndIndex().catch((e) => {
    indexed = null;
    throw e;
  });
  return indexed;
}

async function collapseAndIndex() {
  const groups = await recordings().aggregate<{ _id: string; ids: ObjectId[] }>([
    { $group: { _id: "$callId", ids: { $push: "$_id" }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
  ]).toArray();
  for (const group of groups) {
    const docs = await recordings().find({ _id: { $in: group.ids } }).toArray();
    docs.sort((a, b) =>
      Number(b.status === "saved") - Number(a.status === "saved")
      || Number(!!b.fileId) - Number(!!a.fileId)
      || b.durationSeconds - a.durationSeconds);
    const keep = docs[0];
    for (const extra of docs.slice(1)) {
      if (extra.fileId && String(extra.fileId) !== String(keep?.fileId)) await audioBucket().delete(extra.fileId).catch(() => {});
      await recordings().deleteOne({ _id: extra._id });
    }
  }
  const current = (await recordings().indexes()).find((i) => i.key?.callId === 1 && Object.keys(i.key).length === 1);
  if (!current?.unique) {
    if (current?.name) await recordings().dropIndex(current.name);
    await recordings().createIndex({ callId: 1 }, { unique: true });
  }
}

async function mp3Link(rec: RecordingDoc) {
  const r = await telnyx(`/recordings/${encodeURIComponent(rec.telnyxRecordingId)}`);
  return (r.data?.download_urls?.mp3 as string | undefined) ?? null;
}

/** Download the MP3 into MongoDB (GridFS). Telnyx links expire after 10 minutes,
 *  and the mp3 is sometimes not ready on the first try, so a failure fetches a fresh link. */
export async function saveRecordingAudio(id: ObjectId, fresh = false) {
  const rec = await recordings().findOne({ _id: id, fileId: null });
  if (!rec) return;
  let last = "No download link returned";
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const url = attempt === 0 && !fresh ? rec.sourceUrl : await mp3Link(rec);
      if (!url) throw new Error("No download link returned");
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`Download failed: ${res.status}`);
      const audio = Buffer.from(await res.arrayBuffer());
      if (audio.length < 200) throw new Error("Downloaded file is empty");

      const upload = audioBucket().openUploadStream(`call-${rec.callId}.mp3`, { metadata: { callId: rec.callId, recordingId: id } });
      await pipeline(Readable.from([audio]), upload);
      const r = await recordings().updateOne(
        { _id: id, fileId: null },
        { $set: { fileId: upload.id, sizeBytes: audio.length, status: "saved", error: null, sourceUrl: null } },
      );
      if (!r.modifiedCount) await audioBucket().delete(upload.id); // another request already saved it
      return;
    } catch (e: any) {
      last = String(e.message).slice(0, 500);
      fresh = true;
      if (attempt < 3) await sleep(1500 * (attempt + 1));
    }
  }
  await recordings().updateOne({ _id: id, fileId: null }, { $set: { status: "failed", error: last } });
}
