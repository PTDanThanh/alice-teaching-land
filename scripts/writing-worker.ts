import mongoose from "mongoose";
import { runWritingImportOnce, retryPendingWritingEmbedding } from "@/lib/writing/import-jobs";
let stopping = false;
process.on("SIGTERM", () => { stopping = true; });
process.on("SIGINT", () => { stopping = true; });
async function main() {
 while (!stopping) {
  try { const worked = await runWritingImportOnce(); await retryPendingWritingEmbedding(); if (worked) continue; } catch { console.error("[Writing worker] job polling failed"); }
  await new Promise(resolve => setTimeout(resolve, 3000));
 }
 await mongoose.disconnect();
}
void main();
