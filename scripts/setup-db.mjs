import { randomBytes, scryptSync } from "node:crypto";
import { MongoClient } from "mongodb";

const { MONGODB_URI, MONGODB_DB = "dialer", ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!MONGODB_URI) throw new Error("Set MONGODB_URI");
const client = new MongoClient(MONGODB_URI);
await client.connect();
const db = client.db(MONGODB_DB);

/** unique only among documents where the field is a string */
const uniqueString = (field) => ({ unique: true, partialFilterExpression: { [field]: { $type: "string" } } });

await db.collection("users").createIndex({ email: 1 }, { unique: true });
await db.collection("numbers").createIndex({ number: 1 }, { unique: true });
await db.collection("numbers").createIndex({ agentId: 1 });
await db.collection("calls").createIndex({ startedAt: -1 });
await db.collection("calls").createIndex({ agentId: 1, startedAt: -1 });
await db.collection("calls").createIndex({ agentLegId: 1 });
await db.collection("calls").createIndex({ peerLegId: 1 });
await db.collection("calls").createIndex({ callSessionId: 1 });
await db.collection("calls").createIndex({ inboundLegId: 1 }, uniqueString("inboundLegId"));
await db.collection("recordings").createIndex({ telnyxRecordingId: 1 }, { unique: true });
await db.collection("recordings").createIndex({ startedAt: -1 });
await db.collection("recordings").createIndex({ callId: 1 }, { unique: true });
await db.collection("messages").createIndex({ telnyxId: 1 }, uniqueString("telnyxId"));
await db.collection("messages").createIndex({ agentId: 1, createdAt: -1 });
await db.collection("messages").createIndex({ createdAt: -1 });
await db.collection("activity").createIndex({ createdAt: -1 });
await db.collection("pushSubscriptions").createIndex({ endpoint: 1 }, { unique: true });
await db.collection("pushSubscriptions").createIndex({ userId: 1 });
await db.collection("webhookEvents").createIndex({ processed: 1, receivedAt: -1 });

if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  if (ADMIN_PASSWORD.length < 8) throw new Error("ADMIN_PASSWORD must be at least 8 characters");
  const salt = randomBytes(16).toString("hex");
  const passwordHash = `${salt}:${scryptSync(ADMIN_PASSWORD, salt, 64).toString("hex")}`;
  const r = await db.collection("users").updateOne(
    { email: ADMIN_EMAIL.toLowerCase() },
    { $setOnInsert: { name: "Admin", passwordHash, role: "admin", active: true, sessionVersion: 1, presence: "offline", createdAt: new Date() } },
    { upsert: true },
  );
  console.log(r.upsertedCount ? "Admin created" : "Admin already exists");
}
console.log("MongoDB is ready");
await client.close();
