# Kiến trúc Reading: luồng hiện tại và định hướng production

**Cập nhật:** 29/11/2026
**Phạm vi:** quản trị nội dung Reading, từ vựng và AI, xuất bản, trải nghiệm học viên, audio và lưu trữ.
**Cách đọc:** “Đang có” mô tả hành vi thấy trong source hiện tại; “Đề xuất” là hướng phát triển, chưa mặc định đã được triển khai.

## 1. Tóm tắt kiến trúc

Reading hiện là một **modular monolith** trong Next.js: UI, API route, nghiệp vụ và Mongoose model nằm chung ứng dụng. MongoDB giữ nội dung có cấu trúc và trạng thái xử lý; object storage tương thích S3 (Cloudflare R2 qua `lib/material-storage.ts`) giữ audio câu được tạo. WiktAPI và các provider AI là dịch vụ ngoài.

```mermaid
flowchart LR
  Admin[Admin UI] --> API[Next.js API routes]
  API --> Domain[Reading / Dictionary / AI services]
  Domain --> Mongo[(MongoDB)]
  Domain --> Wikt[WiktAPI]
  Domain --> AI[AI providers]
  Domain --> Piper[Piper TTS runtime]
  Piper --> R2[(R2 object storage)]
  R2 --> Student[Student UI via short-lived signed URL]
  API --> Student
  Student --> Wikt
```

Đây là thiết kế hợp lý cho quy mô hiện tại: dễ triển khai, dùng chung kiểu dữ liệu và tránh phân tán nghiệp vụ quá sớm. Các điểm cần ưu tiên trước khi tăng tải là worker nền, giới hạn kích thước document, lifecycle/backup, cache dùng chung và tính nhất quán của thao tác archive/delete.

## 2. Bản đồ dữ liệu và lưu trữ hiện tại

| Dữ liệu | Nơi lưu | Nội dung / mục đích | Đặc tính |
|---|---|---|---|
| Bài Reading | MongoDB `ReadingMaterial` | Draft, chương, `draftVocabulary`, con trỏ revision đã publish, `archived` | Một document cho mỗi bài; `__v` và optimistic concurrency |
| Bản đã xuất bản | MongoDB `ReadingRevision` | Snapshot content tại thời điểm publish | Tách khỏi draft; ID dạng `${materialId}:v${version}` |
| Tri thức đã duyệt | MongoDB `ApprovedVocabulary` | Nghĩa theo ngôn ngữ, từ, ngữ cảnh đã đánh dấu, lemma và provenance | Khóa `_id` SHA-256 của ngôn ngữ/từ/ngữ cảnh đã chuẩn hóa; upsert có thể cập nhật cùng khóa |
| Lô phân tích | MongoDB `ReadingVocabularyBatch` | Material/chapter, language, fingerprint nội dung, trạng thái, lease worker | Unique identity theo nội dung và generation |
| Mục trong lô | MongoDB `ReadingVocabularyItem` | Candidate, snapshot WiktAPI, AI suggestion, review status, retry/lease, vị trí đã attach | Index unique `(batchId, contextKey)`; phân trang review |
| Audio câu | R2 + MongoDB collection `reading_sentence_audio` | WAV trong R2; manifest ánh xạ identity câu sang object key | Object key theo SHA-256 nội dung audio; URL ký có hạn 5 phút |
| Audio từ phát âm | Dịch vụ ngoài hoặc TTS phía trình duyệt | WiktAPI audio URL, Piper hoặc browser voice | Không phải toàn bộ âm thanh đều được lưu vào kho của ứng dụng |

### 2.1 Draft, revision và xuất bản

1. Admin đọc danh sách qua `GET /api/admin/skills/reading` và lưu bằng `PUT` cùng route.
2. Server kiểm tra role, cấu trúc chương, URL audio, blank position; bài đã tồn tại phải gửi đúng `version`.
3. Mongoose optimistic concurrency ngăn tab cũ ghi đè bản mới; xung đột trả `409`.
4. Khi publish, server kiểm tra version, lấy các annotation còn khớp văn bản, tạo snapshot `ReadingRevision`, sau đó CAS con trỏ `publishedRevisionId`.
5. Học viên chỉ đọc revision đang được trỏ tới qua `/api/skills/reading` và `/api/skills/reading/[id]`; definition đã snapshot không đổi theo lần chỉnh sửa kho từ vựng về sau.

Ưu điểm là học viên không nhìn thấy draft và revision có tính tái lập. Nếu draft thay đổi giữa lúc tạo snapshot và cập nhật con trỏ, publish trả conflict; revision không được trỏ tới có thể còn lại để dọn theo chính sách retention.

### 2.2 Phân tích và duyệt từ vựng

```mermaid
flowchart TD
  A[Admin lưu draft] --> B[Tokenize chương, tạo targets theo context]
  B --> C[Seed ReadingVocabularyBatch/Item vào MongoDB]
  C --> D{Có approved exact-context?}
  D -- Có --> E[Đánh dấu reused/completed]
  D -- Không --> F[Đưa vào processing]
  F --> G[WiktAPI lookup và lưu dictionary snapshot]
  G --> H{Có cần bổ sung AI?}
  H -- Có --> I[AI enrichment, validate schema]
  H -- Không --> J[Candidate từ điển]
  I --> K[Admin review/edit/approve/reject]
  J --> K
  E --> K
  K -- Approve --> L[ApprovedVocabulary]
  K -- Attach --> M[draftVocabulary, chỉ từ đã duyệt]
  M --> N[Publish snapshot vào ReadingRevision]
```

- Tokenizer duy nhất `tokenizeReadingText` giữ nguyên dấu câu/khoảng trắng và đánh `wordIndex` theo từ trong chương. Batch gom mục theo từ và marked context, giữ danh sách positions; giới hạn attach là 30 vị trí mỗi request.
- Lô có fingerprint SHA-256 của chapter text. Đổi text/ngôn ngữ làm lô cũ stale; mục đã được seed, snapshot từ điển, suggestion, lỗi và quyết định review được lưu lại, nên có thể khôi phục UI sau khi rời tab.
- WiktAPI được gọi trước, có timeout 12 giây, cache Next 24 giờ và thêm cache/in-flight dedup trong process. Lỗi lookup là `error`, không bị hiểu nhầm thành “không có từ”.
- AI chỉ được dùng để bổ sung trường văn bản còn thiếu; validator giữ trường WiktAPI đã có và không cho AI tạo URL audio/source. Đề xuất chưa trở thành tri thức chính thức trước khi admin duyệt.
- Khi attach, server tự tokenize draft, kiểm tra batch còn khớp, so sánh bản đã duyệt với kho hiện tại, rồi ghi annotations bằng CAS theo `__v`. Publish snapshot các annotation hợp lệ vào revision.

**Lưu ý về worker:** dữ liệu batch bền vững trong MongoDB, nhưng UI hiện chủ động lặp các request `action: process`; mỗi request xử lý một mục, phía client chờ rồi gọi tiếp. Model đã có lease/claim, retry và giới hạn worker; tuy vậy route tương tác hiện tại không đồng nghĩa có worker nền độc lập. Helper `processVocabularyBatch` có logic worker/heartbeat nhưng không được route batch hiện tại gọi. Đóng tab/dừng client có thể dừng việc khởi chạy request mới; không nên hiểu thao tác “tạm dừng” là hủy chắc chắn tác vụ provider đang chạy.

### 2.3 Học viên tra cứu

- API danh sách chỉ lấy bài có `publishedRevisionId` và đọc metadata từ revision đang được publish.
- Trang chi tiết đọc đúng snapshot, bao gồm annotations và blank positions.
- Renderer dùng `wordIndex + surfaceText + language` để chọn annotation; nếu khớp duy nhất thì hiển thị dictionary entry đã snapshot. Nếu không có annotation hợp lệ, `DictionaryWord` fallback sang live WiktAPI. Không gọi AI trong hover/tap.
- Cloze answer đang bị ẩn thì không mở popup dictionary; giữ UX và tránh làm lộ đáp án.
- Phát âm ưu tiên audio file hợp lệ, sau đó browser TTS; sentence audio được sinh phía server bằng Piper và phục vụ qua URL ký ngắn hạn.

## 3. Đánh giá thiết kế đang áp dụng

| Thiết kế | Ưu điểm | Giới hạn / rủi ro khi tăng quy mô |
|---|---|---|
| Modular monolith | Triển khai và debug đơn giản; ít overhead vận hành; boundary theo `lib/reading`, `lib/ai`, API | API và xử lý nặng cùng runtime; khó scale riêng worker hoặc cô lập quota |
| Mongo document cho draft/revision | Đọc/ghi nội dung một bài thuận tiện; snapshot nguyên vẹn; ít join | Một bài có nhiều chương/annotation có thể tăng nhanh; MongoDB giới hạn document 16 MiB; revision nhân bản toàn bộ content |
| Immutable-style revisions + pointer | Bản học viên ổn định, rollback/audit dễ; publish có CAS | Tạo revision và đổi pointer là hai thao tác; conflict có thể để revision orphan; retention chưa thể hiện trong luồng |
| Approved knowledge theo exact context hash | Tránh lấy nhầm nghĩa cùng mặt chữ như `bank`; truy xuất chính xác và nhanh theo `_id` | Khó tái sử dụng khi context đổi nhẹ; same-key approve ghi đè, không có lịch sử reviewer/version đầy đủ trong model |
| Batch/item persisted trong MongoDB | Phục hồi tiến độ, retry, review phân trang, idempotency theo unique key | Hiện tiến trình phụ thuộc client gọi lặp; lease/heartbeat và index cần vận hành/quan sát; Mongo làm cả nguồn dữ liệu lẫn hàng đợi |
| Dictionary-first + Human review | Giảm AI call, lưu snapshot nguồn, không auto-publish kết quả chưa duyệt | Coverage và format của upstream thay đổi; `fieldSources` chưa thay thế audit trail đầy đủ cho từng lần chỉnh |
| R2 cho audio câu | Không phình database bằng binary; content-addressed key giảm lưu trùng; signed URL giới hạn thời gian | Manifest và object cần dọn đồng bộ; chưa thấy chính sách lifecycle/orphan cleanup; signed URL cần được cấp sau khi xác minh revision |
| Live lookup fallback cho bài cũ | Không cần backfill từ vựng toàn bộ thư viện trước khi rollout | Phụ thuộc availability/latency/giới hạn WiktAPI; cache trong memory không dùng chung giữa instances |

### Điểm cần xác minh trước khi public production

1. **Archive chưa được áp dụng nhất quán:** route `PATCH /api/skills/reading/[id]/archive` đặt `archived`, nhưng public list hiện chỉ lọc `publishedRevisionId` và public detail chỉ kiểm tra revision. Cả hai không lọc `archived`; do đó trạng thái archive hiện chưa đảm bảo ẩn bài với học viên. Admin list cũng không trả field này trong DTO hiện thấy.
2. **Xóa chưa phải một thao tác nguyên tử:** DELETE hiện lần lượt xóa batch items, batches, revisions rồi material; lỗi giữa chừng có thể để dữ liệu dở dang. Không thấy cleanup manifest/audio R2 hoặc tri thức ApprovedVocabulary theo material (tri thức exact-context có thể được chia sẻ giữa nhiều bài, nên không nên xóa bừa).
3. **Một số trạng thái có thể lệch nhau khi lỗi:** attach cập nhật draft trước rồi mới ghi `attachedPositions` vào item; metadata audit thất bại được log nhưng không hoàn tác annotation. Đây là hợp lý nếu audit chỉ là phụ trợ, nhưng UI/metric không được xem metadata ấy là nguồn chân lý.
4. **Kiểm thử:** repository có bộ test `tests/reading`; kiểm thử unit không thay cho test MongoDB thật, WiktAPI/AI integration, R2, cạnh tranh hai admin, hoặc publish/archive end-to-end.

## 4. Định hướng lưu trữ production

### 4.1 MongoDB: giữ dữ liệu có cấu trúc, lập chính sách dung lượng và phục hồi

- Dùng MongoDB managed có replica set, backup tự động/PITR, mã hóa at-rest, phân quyền tài khoản theo least privilege, secret rotation và kiểm tra restore định kỳ. Chọn nhà cung cấp/region theo latency, residency, chi phí và khả năng vận hành thực tế.
- Bảo toàn các ranh giới hiện có: `ReadingMaterial` cho draft, `ReadingRevision` cho snapshot, `ApprovedVocabulary` cho tri thức dùng lại, batch/item cho workflow. Không đưa audio bytes vào MongoDB.
- Đo BSON size của material/revision, số chương, annotation/chương và tốc độ tăng revision. Cảnh báo trước ngưỡng vận hành an toàn, không chờ tới giới hạn 16 MiB.
- Nếu một bài dài hoặc có nhiều annotation tiến gần giới hạn document, tách chapter/revision thành document riêng theo `materialId + revisionId + chapterId`, đồng thời giữ manifest/con trỏ revision để publish vẫn nhất quán. Chỉ làm sau khi có số liệu và migration/rollback plan; hiện mô hình document đơn giản có lợi hơn.
- Thiết lập retention có chủ đích cho batch đã hoàn tất/thất bại và revision cũ: giữ đủ cho audit/rollback, sau thời hạn có thể archive/xóa theo policy. Không TTL revision đang được trỏ tới, batch chưa kết thúc, hoặc tri thức còn được tham chiếu.
- Xem việc thêm lịch sử phiên bản/reviewer vào `ApprovedVocabulary` trước khi cùng context có thể bị nhiều người duyệt/sửa. Có thể lưu immutable approval versions riêng và để document hiện hành là pointer/cache; annotation published vẫn giữ definition snapshot.

### 4.2 R2/object storage: asset, manifest, lifecycle

- Tiếp tục giữ audio và asset dạng binary trong object storage; Mongo chỉ giữ object key, hash, loại nội dung, kích thước, codec, thời điểm tạo, quyền/license và quan hệ revision/material cần thiết.
- Giữ bucket private; chỉ server được ghi manifest và cấp signed URL có thời hạn. Không lưu signed URL vào revision hay database vì URL hết hạn; chỉ lưu object key ổn định.
- Hoàn thiện quy trình asset: tạo object idempotent → kiểm tra metadata/hash → ghi manifest → phát URL. Có job đối soát để tìm object không có manifest, manifest trỏ object thiếu và manifest không còn tham chiếu; cleanup theo grace period, không xóa ngay sau publish/delete.
- Định nghĩa lifecycle theo loại asset, thời hạn giữ bản gốc/biến thể và chính sách backup/replication. Dùng CDN/cache công khai chỉ với asset có quyền truy cập công khai rõ ràng; URL học viên cần giới hạn quyền/thời gian.
- Cân nhắc lưu WAV đã chuẩn hóa/codec tối ưu theo client nếu bandwidth hoặc chi phí tăng; đo chất lượng, kích thước và hỗ trợ trình duyệt trước khi chuyển đổi.

### 4.3 Queue và cache dùng chung

- Khi cần xử lý nền độc lập với tab, chuyển dispatch sang queue bền vững (ví dụ managed queue phù hợp hạ tầng) và worker riêng. Giữ Mongo item làm trạng thái workflow; message chỉ mang batch/item ID, version/hash, không mang nội dung nhạy cảm nếu không cần.
- Yêu cầu idempotency, lease/visibility timeout, retry có backoff, dead-letter, cancellation, quota/rate-limit toàn hệ thống và giới hạn chi phí/provider. Không tự chuyển sang provider trả phí khi quota miễn phí hết nếu chưa có chính sách được duyệt.
- Lưu metrics: queue age/depth, processing latency, retry/failure, WiktAPI error/latency, AI provider/model/usage, cost, cache hit, batch stale và orphan revision/asset. Log ID tương quan và mã lỗi; tránh log toàn văn bài đọc hoặc secrets.
- Nếu chạy nhiều instance, thay cache process-local bằng cache dùng chung (hoặc chấp nhận cache phân tán miss có đo lường). Cache key phải gồm language + normalized word; TTL và invalidation cần phù hợp với nguồn ngoài. Không cache lỗi upstream thành “không tìm thấy”.

## 5. Lộ trình ưu tiên

### Trước khi mở rộng production

1. Sửa/định nghĩa archive: lọc bài archived ở public list/detail và audio authorization, hoặc bỏ endpoint nếu chưa muốn archive có nghĩa đó; bổ sung test.
2. Chốt chiến lược backup/restore MongoDB, private bucket, asset lifecycle và quy trình restore test.
3. Thêm test integration cho lưu draft/version conflict, attach approved-only, publish snapshot, archived access, batch resume/retry và R2 manifest/signing.
4. Bổ sung metric/alert về Mongo document size, provider errors/quota, batch age, orphan revisions/assets; đặt rate limit theo admin/user.

### Khi tải hoặc độ tin cậy đòi hỏi

5. Tách batch processing thành worker + queue để không phụ thuộc tab trình duyệt; giữ xử lý idempotent và human approval.
6. Đặt ngưỡng đo lường để quyết định tách chapter/revision khỏi document; migrate có dual-read/verification/rollback.
7. Thêm approval history/provenance có reviewer, timestamps, nguồn/link/license, phiên bản nguồn và cơ chế revert.
8. Đánh giá CDN/cache, codec audio, phân vùng dữ liệu và retention dựa trên số liệu thực tế; không triển khai microservices chỉ vì dự đoán tải.

## 6. Tài liệu và source liên quan

Tài liệu Phase 2–3 mô tả các pilot trước đó; phần batch trong source hiện đã có persistence MongoDB và review/attach workflow nên khi có khác biệt, ưu tiên code hiện hành:

- [Audit Reading & Dictionary](./Phase_00_Audit_Reading_Dictionary.md)
- [Phase 2 — Reading Dictionary & Admin Vocabulary Review](./PHASE%202%20%E2%80%94%20Reading%20Dictionary%20%26%20Admin%20Vocabulary%20Review.md)
- [Phase 3 — Automatic Reading Analysis Pipeline](./PHASE%203%20%E2%80%94%20Automatic%20Reading%20Analysis%20Pipeline.md)
- [ReadingMaterial model](../src/models/ReadingMaterial.ts), [ReadingRevision model](../src/models/ReadingRevision.ts), [ReadingVocabularyBatch model](../src/models/ReadingVocabularyBatch.ts), [ApprovedVocabulary model](../src/models/ApprovedVocabulary.ts)
- [Reading schema](../src/models/reading/reading-content-schema.ts), [annotation schema](../src/models/reading/annotation-schema.ts)
- [Reading annotation API](../app/api/admin/skills/reading/%5Bid%5D/annotations/route.ts), [publish API](../app/api/admin/skills/reading/%5Bid%5D/publish/route.ts), [student detail API](../app/api/skills/reading/%5Bid%5D/route.ts)
- [Batch generation service](../lib/reading/generate-vocabulary-batch.ts), [batch processing service](../lib/reading/process-vocabulary-batch.ts), [batch review API](../app/api/admin/skills/reading/%5Bid%5D/vocabulary-batches/%5BbatchId%5D/route.ts)
- [WiktAPI service](../lib/dictionary/wiktapi.service.ts), [AI enrichment](../lib/ai/modules/reading-dictionary/suggest.ts), [approved knowledge store](../lib/ai/modules/reading-dictionary/knowledge.ts)
- [Sentence audio storage](../lib/reading/sentence-storage.ts), [R2 storage client](../lib/material-storage.ts)
- [Reading tests](../tests/reading/)
