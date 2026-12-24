import assert from "node:assert/strict";
import { test } from "node:test";
import { Readable } from "node:stream";
import { S3Client, GetObjectCommand, HeadObjectCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import PptxGenJS from "pptxgenjs";
import MaterialUpload from "../src/models/materialUpload";
import { calculateMaterialChecksum } from "../lib/material-file-security";
import { promoteCleanMaterialUpload } from "../lib/material-file-promotion";

test("promote a scanned PPTX to PDF and resume after an interrupted write", {
    skip: !process.env.TEST_LIBREOFFICE,
}, async (t) => {
    for (const key of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"]) {
        process.env[key] = "mock";
    }
    const deck = new PptxGenJS();
    deck.addSlide().addText("Bonjour", { x: 1, y: 1, w: 5, h: 1 });
    const source = await deck.write({ outputType: "nodebuffer" }) as Buffer;
    const job = {
        id: "test", stagingKey: "materials/staging/123e4567-e89b-12d3-a456-426614174000.pptx",
        verifiedKey: "", originalName: "Bonjour.PPTX", fileSize: source.length,
        fileChecksum: calculateMaterialChecksum(source), promotionToken: "token",
        leaseExpiresAt: new Date(Date.now() + 180000),
    };
    let pdf: Buffer | undefined;
    let promotionChecksum = "";
    let verifiedKey = "";
    let committed = false;
    let deleted = false;
    t.mock.method(MaterialUpload, "exists", async () => true);
    t.mock.method(MaterialUpload, "updateOne", async (_: unknown, update: { $set: { promotionChecksum: string } }) => {
        promotionChecksum = update.$set.promotionChecksum;
        return { matchedCount: 1 };
    });
    t.mock.method(MaterialUpload, "findOneAndUpdate", (_: unknown, update: { $set: Record<string, string | number> }) => ({
        lean: async () => {
            const fields = update.$set;
            if (fields.promotionVerifiedKey) {
                verifiedKey = String(fields.promotionVerifiedKey);
                assert.match(verifiedKey, /\.pdf$/);
            } else {
                assert.ok(pdf);
                assert.equal(fields.objectKey, verifiedKey);
                assert.equal(fields.originalName, "Bonjour.pdf");
                assert.equal(fields.contentType, "application/pdf");
                assert.equal(fields.fileSize, pdf.length);
                assert.equal(fields.fileChecksum, calculateMaterialChecksum(pdf));
                committed = true;
            }
            return {};
        },
    }));
    t.mock.method(S3Client.prototype, "send", async (command: unknown) => {
        if (command instanceof GetObjectCommand) {
            const content = command.input.Key === job.stagingKey ? source : pdf;
            assert.ok(content);
            return { Body: Readable.from([content]) };
        }
        if (command instanceof HeadObjectCommand) {
            if (!pdf) throw Object.assign(new Error(), { name: "NotFound" });
            return {};
        }
        if (command instanceof PutObjectCommand) {
            assert.equal(command.input.Key, verifiedKey);
            assert.equal(command.input.ContentType, "application/pdf");
            assert.equal(pdf, undefined);
            pdf = command.input.Body as Buffer;
            assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
            throw new Error("interrupted");
        }
        assert.ok(command instanceof DeleteObjectCommand);
        assert.equal(command.input.Key, job.stagingKey);
        assert.ok(committed);
        deleted = true;
    });
    await assert.rejects(promoteCleanMaterialUpload(job), /interrupted/);
    assert.equal(deleted, false);
    const result = await promoteCleanMaterialUpload({ ...job, verifiedKey, promotionChecksum });
    assert.equal(result.outcome, "promoted");
    assert.ok(deleted);
});
