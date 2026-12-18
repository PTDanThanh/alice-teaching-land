# PHASE 0 — Audit Reading & Dictionary

**Dự án:** Alice Teaching Land | **Phạm vi:** Reading tiếng Anh và tiếng Pháp | **Mốc bàn giao:** trước Phase 4, 27/11/2026 (theo lịch sử dự án).

**Trạng thái:** đã rà soát source được cung cấp; chưa xác minh end-to-end trong repository đầy đủ. Tài liệu này là hồ sơ kỹ thuật và ngữ cảnh bàn giao cho lập trình viên hoặc AI tiếp tục dự án.

## 1. Bối cảnh và mục tiêu

Alice Teaching Land là website học ngoại ngữ. Reading không chỉ cung cấp văn bản đọc mà còn hỗ trợ tra cứu khi học viên gặp từ khó. Yêu cầu ban đầu: hover trên desktop, tap/click trên thiết bị cảm ứng và hiển thị nghĩa tiếng Việt, loại từ, IPA, ví dụ, audio nếu có. Website đã có WiktAPI và UI từ điển. Một số từ không tìm thấy qua API nhưng có trên Wiktionary; một số từ đa nghĩa cần ngữ cảnh để chọn đúng nghĩa. Ví dụ `May` (tháng Năm) và `may` (có thể), `bank` (ngân hàng hoặc bờ sông).

Mục tiêu dài hạn: chuyển phần lớn công việc tra cứu sang lúc giáo viên chuẩn bị bài, AI bổ sung dữ liệu còn thiếu, giáo viên kiểm tra và xác nhận, sau đó tái sử dụng tri thức. Không gọi LLM trực tiếp khi học viên hover. AI Core phải tái sử dụng cho Chatbot và Assessment. Ưu tiên miễn phí, không tự chuyển sang dịch vụ trả phí. Giữ nguyên hệ thống quản lý bản nháp/xuất bản hiện có.

## 2. Nguồn kiểm tra và mức độ xác minh

- ZIP Reading gốc của người dùng (`thư mục không có tiêu đề.zip`): 10 file source nghiệp vụ; bỏ qua metadata `__MACOSX`.
- Source `provider.ts` Chín Rồng trong `Markdown đã dán (1)(20261126-171341).md`: tham khảo cho Phase 1, không phải source Reading.
- Các bản patch Pilot V1, Multi-Provider V2, Unified V3, Automatic Reading V4 đã tạo trong cuộc trò chuyện.
- V4 là baseline tích hợp mới nhất của bộ tài liệu; không coi patch là repository đã deploy.
- Không có response thực tế của từ bị lỗi, không có thông tin billing hoặc API key mới. Không kiểm tra mạng thật trong lần lập tài liệu này.

## 3. Inventory source Reading gốc

| File gốc (tên đã chuẩn hóa) | Trách nhiệm | Quyết định |
|---|---|---|
| `ReadingMaterial.ts` | Bản nháp, con trỏ published revision, optimistic concurrency | Giữ, mở rộng annotation ở Phase 4 |
| `ReadingRevision.ts` | Bản chụp khi xuất bản, validate nội dung | Giữ snapshot; bổ sung dữ liệu qua schema chung |
| `reading-content-schema.ts` | Kind, title, language, level, chapters, blanks, audio | Giữ schema hiện tại; mở rộng chapter có kiểm chứng |
| `published-types.ts` | DTO/kiểu dữ liệu đã xuất bản | Cập nhật khi Phase 4 |
| `reading-admin.tsx` | Editor CMS, quản lý nội dung, preview, đục lỗ | Bổ sung tab vocabulary; giữ hành vi cũ |
| `DictionaryWord.tsx` | Component tra nghĩa và hiển thị pronunciation | Tái sử dụng cả hai mode |
| `api/admin/reading/route.ts` | Danh sách bài đã xuất bản | Không nhầm với API lưu draft |
| `api/admin/skills/[id]/publish/route.ts` | Publish theo version | Giữ cơ chế version và conditional update |
| `api/skills/reading/[id]/route.ts` | Trả chi tiết published reading | Mở rộng DTO sau khi có annotation |
| `api/skills/reading/dictionary/route.ts` | Live lookup WiktAPI | Tách logic thành service dùng chung |

ZIP gốc có một số tên đường dẫn dạng `api:...:route.ts`, không bảo đảm vị trí thật trong repo. Luôn đối chiếu alias import trước khi copy.

## 4. Kiến trúc dữ liệu đã tồn tại

### 4.1 ReadingMaterial

- `_id`: string, mặc định UUID.
- `draft`: dùng `readingContentSchema`, bắt buộc.
- `publishedRevisionId`: string hoặc null, tham chiếu `ReadingRevision`.
- `timestamps: true`, `optimisticConcurrency: true`, index `updatedAt: -1`.
- Mọi chỉnh sửa nội dung của admin thuộc draft, không nên thay đổi revision cũ.

### 4.2 ReadingRevision

- `_id`: string; model có default UUID, nhưng publish route chủ động dùng `${id}:v${version}`.
- `materialId`, `content`, `publishedAt` có `immutable: true`.
- `versionKey: false`; index `{ materialId: 1, publishedAt: -1 }`.
- Validate: mỗi chương phải có text khi publish; nếu kind book, mỗi chương cần title.
- Revision content dùng chung schema với draft. Đây là điểm thuận lợi để snapshot annotation ở Phase 4. Không coi `immutable` là bảo mật tuyệt đối trước mọi cách ghi trực tiếp vào database.

### 4.3 ReadingContent

| Field | Kiểu/điều kiện |
|---|---|
| kind | `passage` hoặc `book` |
| title | bắt buộc |
| description | mặc định rỗng |
| language | `en` hoặc `fr` |
| level | A1, A2, B1, B2, C1, C2 |
| chapters | ít nhất một; passage có đúng một; ID không trùng |
| chapter.id | ID ổn định do editor tạo |
| chapter.title | có thể rỗng trong draft |
| chapter.text | giữ nguyên xuống dòng và khoảng trắng |
| chapter.blankPositions | mảng index từ, không trùng, không vượt số từ |
| chapter.audioUrl | URL audio của chương, khác với audio từng từ |

`blankPositions` được kiểm tra bằng `tokenizeReadingText` từ `@/lib/reading/normalizer`. Từ điển phải dùng đúng hệ index này, không tự tạo tokenizer khác rồi giả định tương thích.

### 4.4 Luồng publish

```mermaid
flowchart TD
 A[Admin gửi material ID và draft version] --> B[Kiểm tra đăng nhập và quyền admin]
 B --> C[Đọc ReadingMaterial]
 C --> D{__v khớp?}
 D -- Không --> E[409 Conflict]
 D -- Có --> F[Tạo revision ID từ material ID và version]
 F --> G[Tạo snapshot content từ draft]
 G --> H[Conditional update publishedRevisionId với __v cũ]
 H --> I{matchedCount = 1?}
 I -- Có --> J[Trả publishedRevisionId]
 I -- Không --> E
```

Publish route xử lý duplicate key để tái sử dụng revision của cùng phiên bản; nếu con trỏ đã trỏ đúng revision thì trả lại ngay. Việc publish chỉ đổi con trỏ, không tự tăng `__v`. Nếu draft thay đổi giữa lúc tạo snapshot và update pointer, trả 409; snapshot có thể tồn tại nhưng chưa được trỏ tới. Phase 4 không được làm mất tính chất này.

## 5. Live Dictionary hiện tại

`DictionaryWord.tsx` có hai chế độ đầu vào loại trừ lẫn nhau:

```ts
type Props = { children: ReactNode } & (
  | { entry: ReadingDefinition; word?: never; language?: never }
  | { entry?: never; word: string; language: Language }
);
```

Mode `entry` hiển thị định nghĩa đã chuẩn bị, mode `word/language` thực hiện live lookup. Component hỗ trợ tương tác chuột, bàn phím, click/tap, trạng thái loading/error, các nghĩa, phiên âm và nguồn. Vì đã có mode entry nên Phase 4 chỉ cần cung cấp đúng dữ liệu cho renderer, không cần thay UI từ đầu. V4 chưa thay renderer học viên thực tế.

### 5.1 WiktAPI contract

- Base URL dùng trong code: `https://api.wiktapi.dev/v1/vi/word`.
- `vi` là edition; `lang=en|fr` là ngôn ngữ từ.
- Query cả `/word/{word}?lang=...` và `/word/{word}/definitions?lang=...`.
- Lọc `lang_code` đúng ngôn ngữ, yêu cầu `pos`, yêu cầu có `glosses` khác rỗng.
- Giữ chữ hoa/thường; chuẩn hóa Unicode NFC ở public route.
- Trích ví dụ đầu tiên có text; ghép audio/IPA chỉ khi xác định được bản ghi tương ứng duy nhất theo nhóm glosses.
- Timeout service 12 giây; Next.js `revalidate: 86400`; đây là cấu hình cache, không phải bằng chứng upstream luôn có dữ liệu mới.
- HTTP 404 upstream tương ứng nguồn không có dữ liệu; lỗi HTTP khác được ném ra và public route trả 502. Public route có thể trả 200 với `entries: []` khi không tìm thấy mục hợp lệ.

### 5.2 Phân tích nguyên nhân

| Hiện tượng | Điều đã biết | Điều phải kiểm tra thêm |
|---|---|---|
| Wiki có nhưng API thiếu | API response được lọc theo ngôn ngữ/POS/glosses | Raw response, edition, coverage, độ mới dữ liệu |
| May/may | Không gửi ngữ cảnh trong live lookup | Hai response thực tế và chính xác của glosses |
| went/go, biến thể tiếng Pháp | Chưa có lemmatization được xác minh | Lemma fallback và inflection |
| bank nhiều nghĩa | Live lookup nhận word/lang, không nhận occurrence | Chọn nghĩa theo câu/đoạn |
| Thiếu IPA/audio | Parser chỉ ghép âm khi xác định duy nhất | Kiểm tra nguồn, accent, license |
| API lỗi mạng | Khác với không tìm thấy từ | Không coi outage là missing entry |

Không kết luận mọi lỗi là do AI không hiểu ngữ cảnh. Live WiktAPI là dịch vụ lookup; coverage, parser, case và morphology là các bài toán độc lập với WSD (Word Sense Disambiguation).

## 6. Quyết định thiết kế sau audit

1. Dictionary-first: tận dụng WiktAPI và nguồn đã duyệt; Wiktionary trực tiếp là fallback dự kiến, chưa implement đến V4.
2. Human-in-the-loop: dữ liệu AI chỉ là đề xuất; không tự xuất bản.
3. Exact-context reuse trước semantic search; không coi cùng chữ là cùng nghĩa.
4. Unified AI Provider: một provider.ts, config.ts, types.ts; nghiệp vụ riêng trong modules.
5. Snapshot: annotation nằm trong published revision để học viên không nhận nghĩa thay đổi bất ngờ từ kho mutable.
6. Free-tier-first: Groq chính, Gemini fallback; OpenAI chưa triển khai. Chi phí 0 là mục tiêu, không phải bảo đảm.
7. Modular monolith trước microservice. Hosting website/API linh hoạt; Home Server và storage không bị thay đổi bởi patch AI.

## 7. Phạm vi giữ lại và không làm

Giữ: editor, blankPositions, versioning, MongoDB, authentication, public lookup, UI DictionaryWord. Không sao chép prompt tư vấn thép, pricing engine, crawler, demo mode Chín Rồng. Không huấn luyện trọng số LLM; chưa thêm embedding, vector index, persistent queue hoặc tự động publish. Không thay đổi mô hình Local-first Hybrid Storage của Alice.

## 8. Checklist xác minh ở repository thực tế

- [ ] Xác định đúng file paths và alias `@/`.
- [ ] Kiểm tra API draft GET/PUT thực tế, serialization và version contract.
- [ ] Lấy raw response WiktAPI cho May/may, bank, went, từ Pháp có dấu; không ghi API key.
- [ ] Kiểm tra UI hover/tap/keyboard, audio có URL hợp lệ và trạng thái lỗi.
- [ ] Kiểm tra passage/book, đổi chương, blankPositions, revision pointer.
- [ ] Kiểm tra người dùng thường không gọi được API admin.
- [ ] Chạy typecheck, lint, build và regression test trên repo đầy đủ.

## 9. Bàn giao sang Phase 1–4

Phase 1 xây hạ tầng AI; Phase 2 xây từ vựng và review; Phase 3 tự động phân tích chương theo lượt; Phase 4 dự kiến nối approved vocabulary vào draft/revision/renderer. Các file còn thiếu: `lib/reading/normalizer.ts`, `app/api/admin/skills/reading/route.ts` (GET/PUT), renderer phía học viên, `package.json`, `tsconfig.json`, helper auth/DB và DTO nếu riêng. Không ghi đè file chưa xem. Phase 4 phải giữ hành vi bài cũ không annotation và cơ chế concurrency hiện tại.
