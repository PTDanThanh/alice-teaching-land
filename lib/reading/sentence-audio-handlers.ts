import { splitReadingSentences } from "./sentences";

type ReadingChapter = {
  id: string;
  text?: string;
};

type ReadingContent = {
  language: "en" | "fr";
  chapters: ReadingChapter[];
};

type SessionUser = { role?: string } | null;

type StorageDependencies = {
  manifestId: (
    materialId: string,
    chapterId: string,
    language: string,
    chapterText: string,
    sentenceId: string,
  ) => string;
  audioKey: (id: string) => Promise<string | undefined>;
  signedAudio: (key: string) => Promise<string>;
};

type AdminDependencies = StorageDependencies & {
  getCurrentSessionUser: () => Promise<SessionUser>;
  findDraft: (
    materialId: string,
  ) => Promise<{ version: number; draft: ReadingContent } | null>;
  storeAudio: (id: string, wav: Buffer) => Promise<string>;
  synthesize: (text: string, language: "en" | "fr") => Promise<Buffer>;
};

type StudentDependencies = StorageDependencies & {
  isPublishedRevision: (
    materialId: string,
    revisionId: string,
  ) => Promise<boolean>;
  findRevision: (
    materialId: string,
    revisionId: string,
  ) => Promise<ReadingContent | null>;
};

type RouteParams = { params: Promise<{ id: string }> };

function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function isReadingId(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function findSentence(
  content: ReadingContent,
  chapterId: string,
  sentenceId: string,
) {
  const chapter = content.chapters.find((item) => item.id === chapterId);
  if (!chapter) return null;

  const chapterText = chapter.text ?? "";
  const sentence = splitReadingSentences(chapterText).find(
    (item) => item.id === sentenceId,
  );

  return sentence ? { chapter, chapterText, sentence } : null;
}

export function createReadingSentenceAudioAdminPost(
  dependencies: AdminDependencies,
) {
  return async function POST(request: Request, { params }: RouteParams) {
    const user = await dependencies.getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") {
      return reply({ error: "Bạn cần quyền admin." }, 403);
    }

    const { id } = await params;
    if (!isReadingId(id)) {
      return reply({ error: "ID bài Reading không hợp lệ." }, 400);
    }

    const body: unknown = await request.json().catch(() => null);
    if (
      typeof body !== "object" ||
      body === null ||
      Array.isArray(body) ||
      !("version" in body) ||
      typeof body.version !== "number" ||
      !Number.isSafeInteger(body.version) ||
      body.version < 0 ||
      !("chapterId" in body) ||
      typeof body.chapterId !== "string" ||
      !("sentenceId" in body) ||
      typeof body.sentenceId !== "string"
    ) {
      return reply({ error: "Thiếu phiên bản, chương hoặc câu." }, 400);
    }

    const draft = await dependencies.findDraft(id);
    if (!draft?.draft) return reply({ error: "Không tìm thấy bản nháp." }, 404);
    if (draft.version !== body.version) {
      return reply(
        { error: "Bản nháp đã thay đổi. Hãy tải lại bài trước khi tạo audio." },
        409,
      );
    }

    const result = findSentence(draft.draft, body.chapterId, body.sentenceId);
    if (!result) return reply({ error: "Không tìm thấy chương hoặc câu." }, 404);

    const text = result.sentence.text.trim();
    if (!text || text.length > 500) {
      return reply({ error: "Câu cần có từ 1 đến 500 ký tự." }, 400);
    }

    const { chapter, chapterText, sentence } = result;
    const entryId = dependencies.manifestId(
      id,
      chapter.id,
      draft.draft.language,
      chapterText,
      sentence.id,
    );
    const isCurrentDraft = async () => {
      const latestDraft = await dependencies.findDraft(id);
      return latestDraft?.version === body.version;
    };
    const existingKey = await dependencies.audioKey(entryId);
    if (existingKey) {
      if (!(await isCurrentDraft())) {
        return reply(
          { error: "Bản nháp đã thay đổi. Hãy tải lại bài trước khi tạo audio." },
          409,
        );
      }

      return reply({ url: await dependencies.signedAudio(existingKey) });
    }

    const wav = await dependencies.synthesize(text, draft.draft.language);
    if (!(await isCurrentDraft())) {
      return reply(
        { error: "Bản nháp đã thay đổi. Hãy tải lại bài trước khi tạo audio." },
        409,
      );
    }

    const key = await dependencies.storeAudio(entryId, wav);
    return reply({ url: await dependencies.signedAudio(key) });
  };
}

export function createReadingSentenceAudioStudentGet(
  dependencies: StudentDependencies,
) {
  return async function GET(request: Request, { params }: RouteParams) {
    const { id } = await params;
    if (!isReadingId(id)) {
      return reply({ error: "ID bài Reading không hợp lệ." }, 400);
    }

    const query = new URL(request.url).searchParams;
    const revisionId = query.get("revisionId");
    const chapterId = query.get("chapterId");
    const sentenceId = query.get("sentenceId");
    if (!revisionId || !chapterId || !sentenceId) {
      return reply({ error: "Thiếu phiên bản, chương hoặc câu." }, 400);
    }

    if (!(await dependencies.isPublishedRevision(id, revisionId))) {
      return reply({ error: "Không tìm thấy phiên bản đã xuất bản." }, 404);
    }

    const content = await dependencies.findRevision(id, revisionId);
    if (!content) {
      return reply({ error: "Không tìm thấy phiên bản đã xuất bản." }, 404);
    }

    const result = findSentence(content, chapterId, sentenceId);
    if (!result) return reply({ error: "Không tìm thấy chương hoặc câu." }, 404);

    const entryId = dependencies.manifestId(
      id,
      result.chapter.id,
      content.language,
      result.chapterText,
      result.sentence.id,
    );
    const key = await dependencies.audioKey(entryId);
    if (!key) return reply({ error: "Chưa có audio cho câu này." }, 404);

    // Kiểm tra lại để không cấp URL nếu bài vừa được xuất bản phiên bản mới.
    if (!(await dependencies.isPublishedRevision(id, revisionId))) {
      return reply({ error: "Không tìm thấy phiên bản đã xuất bản." }, 404);
    }

    return new Response(null, {
      status: 302,
      headers: {
        "Cache-Control": "no-store",
        Location: await dependencies.signedAudio(key),
      },
    });
  };
}
