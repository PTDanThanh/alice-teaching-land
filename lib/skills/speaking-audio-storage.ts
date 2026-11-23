import "server-only";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";

import { getR2Bucket, getR2Client } from "@/lib/material-storage";

const maxAudioBytes = 8 * 1024 * 1024;
const speakingAudioKeyPattern =
  /^speaking\/audio\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.wav$/i;

export function isValidSpeakingAudioKey(key: string) {
  return speakingAudioKeyPattern.test(key);
}

export async function uploadSpeakingAudio(audio: Buffer) {
  if (
    audio.length <= 44
    || audio.length > maxAudioBytes
    || audio.toString("ascii", 0, 4) !== "RIFF"
    || audio.toString("ascii", 8, 12) !== "WAVE"
  ) {
    throw new Error("SPEAKING_AUDIO_INVALID");
  }

  const key = `speaking/audio/${randomUUID()}.wav`;
  await getR2Client().send(
    new PutObjectCommand({
      Bucket: getR2Bucket(),
      Key: key,
      Body: audio,
      ContentType: "audio/wav",
      CacheControl: "private, no-store",
    }),
  );
  return key;
}

export async function deleteSpeakingAudio(key: string) {
  if (!isValidSpeakingAudioKey(key)) {
    throw new Error("SPEAKING_AUDIO_KEY_INVALID");
  }
  await getR2Client().send(
    new DeleteObjectCommand({
      Bucket: getR2Bucket(),
      Key: key,
    }),
  );
}

export async function getSpeakingAudioSignedUrl(key: string) {
  if (!isValidSpeakingAudioKey(key)) {
    throw new Error("SPEAKING_AUDIO_KEY_INVALID");
  }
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
