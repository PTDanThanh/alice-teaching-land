import mongoose from "mongoose";
import type { NextRequest } from "next/server";
import { checkOrigin, errorResponse, json } from "@/lib/auth/http";
import { requireSessionUser } from "@/lib/auth/session";
import { labels, modeLabels, type Entry } from "@/lib/learning-library";

type RecordRow = Entry & { _id: string; owner: string };
const records = () => mongoose.connection.collection<RecordRow>("learning_library");

export async function GET() {
  try {
    const user = await requireSessionUser();
    const entries = await records().find({ owner: user.id }, {
      projection: { _id: 0, owner: 0 },
    }).sort({ updatedAt: -1 }).toArray();
    return json({ owner: user.id, entries });
  } catch (error) {
    return errorResponse(error);
  }
}

async function change(request: NextRequest, remove: boolean) {
  try {
    checkOrigin(request);
    const user = await requireSessionUser();
    const body = await request.json().catch(() => null);
    if (!body || body.owner !== user.id) return json({ message: "Phiên không hợp lệ." }, 403);
    const { list, kind, id, title, position = 0, total = 0, mode = "" } = body;
    if ((list !== "saved" && list !== "progress") ||
        typeof kind !== "string" || !Object.hasOwn(labels, kind) ||
        typeof id !== "string" || !id.trim() || id.length > 200 || /^\.{1,2}$/.test(id) ||
        /[\\/]/.test(id)) return json({ message: "Mục không hợp lệ." }, 400);

    const filter = { _id: JSON.stringify([user.id, list, kind, id]), owner: user.id };
    if (remove) {
      await records().deleteOne(filter);
    } else {
      if (typeof title !== "string" || !title.trim() || title.length > 500 ||
          !Number.isSafeInteger(total) || total < 0 || total > 100000 ||
          !Number.isSafeInteger(position) || position < 0 || position >= Math.max(1, total) ||
          typeof mode !== "string" || (mode && mode !== "transcript" && !Object.hasOwn(modeLabels, mode))) {
        return json({ message: "Tiến độ không hợp lệ." }, 400);
      }
      await records().updateOne(filter, { $set: {
        kind: kind as Entry["kind"], list, id, title: title.trim(), position, total, mode,
        updatedAt: new Date().toISOString(),
      } }, { upsert: true });
    }
    return json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}

export const PUT = (request: NextRequest) => change(request, false);
export const DELETE = (request: NextRequest) => change(request, true);
