import { createHash } from "node:crypto";
import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { readWritingBytes } from "@/lib/writing/request-body";
import { MAX_DOCX_BYTES, readDocxParagraphs } from "@/lib/writing/read-docx";
import { parseTrainingParagraphs, WritingInputError } from "@/lib/writing/parse-training";
import WritingPrompt from "@/src/models/WritingPrompt";

import { enqueueWritingImport, writingImportStatus } from "@/lib/writing/import-jobs";

export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const query = new URL(request.url).searchParams;
    const language = query.get("language");
    if (language !== "en" && language !== "fr") throw new WritingInputError("Chọn tiếng Anh hoặc tiếng Pháp.");
    const bytes = await readWritingBytes(request, MAX_DOCX_BYTES);
    const topics = parseTrainingParagraphs(await readDocxParagraphs(bytes), language);
    if (query.get("mode") === "auto") return reply({ jobId: await enqueueWritingImport(topics, String(user.id)) }, 202);
    if (query.get("mode") !== "save") return reply({ topics });

    await connectToDatabase();
    const saved = [];
    for (const topic of topics) {
      const importKey = createHash("sha256").update(JSON.stringify(topic)).digest("hex");
      const _id = new mongoose.Types.ObjectId(importKey.slice(0, 24));
      const fields = {
        importKey, title: topic.title, instructions: topic.instructions, sample: topic.sample,
        language, level: topic.level, version: 1, status: "draft" as const, training: topic,
      };
      const newDraft = new WritingPrompt(fields);
      await newDraft.validate();
      try {
        const result = await WritingPrompt.updateOne({ _id, importKey }, { $setOnInsert: { ...fields, createdAt: new Date(), updatedAt: new Date() } }, {
          upsert: true, timestamps: false,
        });
        saved.push({ title: topic.title, created: result.upsertedCount === 1 });
      } catch (error) {
        if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000 ||
            !(await WritingPrompt.exists({ _id, importKey }))) throw error;
        saved.push({ title: topic.title, created: false });
      }
    }
    return reply({ saved, jobId: await enqueueWritingImport(topics, String(user.id)) });
  } catch (error) {
    if (error instanceof WritingInputError) return reply({ error: error.message }, 400);
    console.error("[Admin Writing POST]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}

export async function GET(request: Request) {
 const user = await getCurrentSessionUser();
 if (!user) return reply({ error: "Unauthorized" }, 401);
 if (user.role !== "admin") return reply({ error: "Forbidden" }, 403);
 const id = new URL(request.url).searchParams.get("jobId") ?? "";
 if (!/^[a-f0-9]{64}$/.test(id)) return reply({ error: "Invalid job" }, 400);
 const job = await writingImportStatus(id, String(user.id));
 return job ? reply(job) : reply({ error: "Not found" }, 404);
}
