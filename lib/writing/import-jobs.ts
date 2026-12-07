import "server-only";
import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import type { ImportedTopic } from "./types";
import { indexWritingRule } from "./rule-store";
import { ingestNote } from "./ingestion";
type Outcome = Awaited<ReturnType<typeof ingestNote>>;
type Job =
    {
        _id: string;
        actor: string;
        topics: ImportedTopic[];
        status: "queued" | "processing" | "completed" | "failed";
        cursor: number;
        outcomes: Outcome[];
        attempts: number;
        leaseUntil: Date;
        token?: string;
        createdAt: Date
    };
async function jobs() { await connectToDatabase(); return mongoose.connection.db!.collection<Job>("writing_import_jobs"); }
export async function enqueueWritingImport(topics: ImportedTopic[], actor: string) {
    const _id = createHash("sha256").update(JSON.stringify([actor, topics])).digest("hex");
    await (await jobs()).updateOne({ _id }, { $setOnInsert: { actor, topics, status: "queued", cursor: 0, outcomes: [], attempts: 0, leaseUntil: new Date(0), createdAt: new Date() } }, { upsert: true });
    return _id;
}
export async function writingImportStatus(id: string, actor: string) {
    const job = await (await jobs()).findOne({ _id: id, actor });
    return job && { id, status: job.status, processed: job.cursor, total: job.topics.reduce((n, t) => n + t.notes.length, 0), outcomes: job.outcomes };
}
export async function runWritingImportOnce() {
    const c = await jobs(), token = randomUUID();
    const job = await c.findOneAndUpdate({ status: { $in: ["queued", "processing"] }, leaseUntil: { $lte: new Date() } }, { $set: { status: "processing", token, leaseUntil: new Date(Date.now() + 600000) }, $inc: { attempts: 1 } }, { returnDocument: "after", sort: { createdAt: 1 } });
    if (!job) return false;
    const filter = { _id: job._id, token };
    if (job.attempts > 3) { await c.updateOne(filter, { $set: { status: "failed" } }); return true; }
    const notes = job.topics.flatMap(topic => topic.notes.map(note => ({ topic, note })));
    try {
        for (let i = job.cursor; i < notes.length; i++) {
            const { topic, note } = notes[i];
            const outcome = await ingestNote(topic, note, job.actor);
            const result = await c.updateOne(filter, { $set: { cursor: i + 1, attempts: 0, leaseUntil: new Date(Date.now() + 600000) }, $push: { outcomes: outcome } });
            if (!result.matchedCount) return true;
        }
        await c.updateOne(filter, { $set: { status: "completed" } });
    } catch { await c.updateOne(filter, { $set: { status: "queued", leaseUntil: new Date(Date.now() + 30000) } }); }
    return true;
}

export async function retryPendingWritingEmbedding() {
    await connectToDatabase();
    const c = mongoose.connection.db!.collection<{ _id: string; kind: string; embeddingStatus: string; embeddingRetryAt?: Date }>("knowledge_entries");
    const row = await c.findOneAndUpdate({ kind: "writing_rule", embeddingStatus: "pending", $or: [{ embeddingRetryAt: { $exists: false } }, { embeddingRetryAt: { $lte: new Date() } }] }, { $set: { embeddingRetryAt: new Date(Date.now() + 300000) } }, { returnDocument: "after", projection: { _id: 1 } });
    if (!row) return;
    try { await indexWritingRule(row._id); } catch { /* retry after cooldown */ }
}
