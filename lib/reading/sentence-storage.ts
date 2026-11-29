import "server-only";

import { createHash } from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import mongoose from "mongoose";

import { getR2Bucket, getR2Client } from "@/lib/material-storage";

type AudioManifest = {
    _id: string;
    key: string;
};

function manifests() {
    return mongoose.connection.collection<AudioManifest>(
        "reading_sentence_audio",
    );
}

export function manifestId(
    materialId: string,
    chapterId: string,
    language: string,
    chapterText: string,
    sentenceId: string,
): string {
    const identity = [
        materialId,
        chapterId,
        language,
        chapterText,
        sentenceId,
    ];

    return createHash("sha256")
        .update(JSON.stringify(identity))
        .digest("hex");
}

export async function audioKey(id: string): Promise<string | undefined> {
    const document = await manifests().findOne({ _id: id });
    return document?.key;
}

export async function storeAudio(id: string, wav: Buffer): Promise<string> {
    const digest = createHash("sha256").update(wav).digest("hex");
    const key = `reading/sentence-audio/${digest}.wav`;

    await getR2Client().send(
        new PutObjectCommand({
            Bucket: getR2Bucket(),
            Key: key,
            Body: wav,
            ContentType: "audio/wav",
        }),
    );

    try {
        await manifests().updateOne(
            { _id: id },
            { $setOnInsert: { key } },
            { upsert: true },
        );
    } catch (error) {
        // Hai yêu cầu có thể cùng tạo manifest cho một câu.
        if (
            !(error instanceof Error) ||
            !("code" in error) ||
            error.code !== 11000
        ) {
            throw error;
        }
    }

    const savedKey = await audioKey(id);
    if (!savedKey) throw new Error("Chưa lưu được liên kết audio.");

    return savedKey;
}

export function signedAudio(key: string): Promise<string> {
    return getSignedUrl(
        getR2Client(),
        new GetObjectCommand({
            Bucket: getR2Bucket(),
            Key: key,
            ResponseContentType: "audio/wav",
        }),
        { expiresIn: 300 },
    );
}