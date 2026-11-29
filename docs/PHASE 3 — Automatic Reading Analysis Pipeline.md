# PHASE 3 — Automatic Reading Analysis Pipeline

**Dự án:** Alice Teaching Land | **Baseline:** Alice AI Core V4 | **Trạng thái:** đã viết bản interactive batch pilot; 5/5 test analysis và 14/14 test core offline đạt; chưa production integration.

## 1. Mục tiêu và phạm vi

V3 cho phép giáo viên phân tích từng từ. Với bài dài hoặc sách nhiều chương, công việc chọn từng từ tốn thời gian. Phase 3 tự xây danh sách mục phân tích từ toàn chương, xử lý theo lượt tối đa 30 mục, giữ tiến độ trong tab, ưu tiên approved knowledge, giảm gọi LLM khi WiktAPI chỉ có một nghĩa ứng viên. Giáo viên vẫn phải xác nhận tất cả tri thức mới.

Quyết định có chủ đích: **không tự gọi AI khi upload/typing**. Giáo viên chủ động bấm nút để tránh lãng phí token trong lúc sửa bài. Đây không phải batch API của nhà cung cấp, không phải worker chạy nền, không phải persistent queue. Không có AI tự publish.

## 2. Source map và migration V3 → V4

| Path | Thay đổi |
|---|---|
| `lib/reading/vocabulary-analysis.ts` | Mới: target extraction/grouping/batch selection |
| `components/admin/skills/reading/VocabularyPanel.tsx` | Sửa: batch UI, stop/resume, filters, manual, forceAI |
| `lib/ai/modules/reading-dictionary/suggest.ts` | Sửa: shortcut một dictionary candidate |
| `app/api/admin/skills/reading/vocabulary/suggest/route.ts` | Sửa: forceAI, giữ auth/validation |
| `tests/analysis.test.cjs` | Mới: 5 tests |
| `tests/run-analysis.sh` | Mới: strict compile và chạy tests |

Giữ nguyên `provider.ts`, `config.ts`, `types.ts`, `knowledge.ts`, `ApprovedVocabulary.ts`, approve route, public dictionary, `reading-admin.tsx` V3 và normalizer dự án. Không yêu cầu env mới hoặc collection mới. Nếu chưa tích hợp V3, V4 là full patch nhưng không phải full repository. Không cài lần lượt V1/V2/V3/V4.

## 3. Data contract và thuật toán

```ts
export type AnalysisToken = { value: string; wordIndex: number | null };
export type AnalysisTarget = {
  id: string;
  word: string;
  context: string;
  positions: number[];
  tokenIndex: number;
};
export const ANALYSIS_LIMIT = 30;
```

`tokenizeReadingText(text)` import từ `@/lib/reading/normalizer`, trả token chứa value/wordIndex. `wordIndex` là index của từ trong chương, không phải index ký tự hoặc index toàn bộ token. Normalizer thật chưa được cung cấp, nên khả năng bảo toàn whitespace và index mới được giả lập trong tests.

### 3.1 buildAnalysisTargets

1. Duyệt token theo thứ tự.
2. Bỏ token có wordIndex null, không có chữ Unicode, có ký tự ngoài regex `^[\p{L}\p{M} '’.-]+$`, hoặc dài >100.
3. Lấy window token từ `max(0,i-24)` đến trước `i+25` (tối đa 49 token gồm target); đánh dấu `[[value]]` ở đúng token i, nối `.join('')` để giữ chuỗi tokenizer cung cấp.
4. Bỏ context >4000 ký tự.
5. Tạo ID JSON array gồm word NFC và context NFC, gộp whitespace và trim. Không lowercase.
6. Nếu ID đã có trong Map, thêm wordIndex vào positions; nếu chưa có, tạo target giữ tokenIndex và word/context ban đầu.
7. Trả Map values theo thứ tự xuất hiện.

Đây là exact marked-window grouping, không phải semantic matching, sentence boundary detection hay NLP lemmatization. Một từ có thể có nhiều target nếu window khác nhau. Hai occurrence cùng spelling có thể được gộp chỉ khi marked context giống hệt sau normalize. Không tự chọn danh sách từ khó theo CEFR; mọi token hợp lệ đều là ứng viên, admin có thể skip.

### 3.2 selectBatch

```ts
return targets.filter(t => !completed.has(t.id))
  .slice(0, Math.max(0, Math.min(ANALYSIS_LIMIT, limit)));
```

Mỗi lượt chọn tối đa 30 ID chưa complete. UI tính completed từ rows có item hoặc skipped. Pending review vẫn được tính đã phân tích; approved là trạng thái riêng. Item lỗi chưa có dữ liệu không complete. Nếu reanalysis thất bại nhưng item cũ vẫn tồn tại thì row có thể vừa có item vừa có error, cần kiểm thử UX.

### 3.3 Ví dụ phân biệt ngữ cảnh

- `I [[may]] visit Paris in May.` → có thể.
- `I may visit Paris in [[May]].` → tháng Năm.
- `We sat on the [[bank]] of the river.` → bờ sông.
- `I deposited money in the [[bank]].` → ngân hàng.

Đây là kết quả nghĩa mong đợi, không phải output API đã đo. Marker ở vị trí khác nhau tạo key khác. Window thực tế có thể bao gồm nhiều câu và punctuation; không cắt chính xác theo ví dụ câu ngắn.

## 4. Luồng xử lý end-to-end hiện tại

```mermaid
flowchart TD
 A[Admin mở Vocabulary tab chương] --> B[tokenizeReadingText]
 B --> C[buildAnalysisTargets]
 C --> D[Chọn batch <= 30]
 D --> E[POST suggest từng target]
 E --> F{Approved exact context?}
 F -- Có --> G[Reuse approved]
 F -- Không --> H[WiktAPI lookup]
 H -- Một candidate --> I[Pending dictionary]
 H -- Zero hoặc nhiều candidates --> J[Groq / Gemini]
 J --> K[Pending AI]
 G --> L[Update local row/progress]
 I --> L
 K --> L
 L --> M{Còn target?}
 M -- Có --> E
 M -- Không --> N[Admin review từng mục]
 E -- Error --> O[Stop và giữ kết quả trong tab]
 O --> D
 N --> P[POST approve]
 P --> Q[ApprovedVocabulary MongoDB]
```

Không có đường nối Q vào ReadingMaterial/Revision ở bản V4. Học viên hiện không nhận các row đã duyệt tự động từ luồng này.

## 5. UI state và lifecycle

`VocabularyPanel` là client component. `useMemo` tính tokens/targets; `rows: Record<string, Row>` với Row gồm item/error/skipped. `selected` giữ target ID; `busy` ngăn thao tác đồng thời; `message` thông báo progress; `filter` all/pending/approved/remaining; `active` ref lưu AbortController. Cleanup unmount abort active request.

Editor truyền `key=JSON.stringify([chapter.id,chapter.text,form.language])`. Mọi lần remount do đổi chương/text/language hoặc rời tab làm mất local rows. Approved store vẫn còn. Khi phân tích lại cùng context, API có thể lấy approved. Không tự hydrate mọi row khi mount.

### 5.1 run(batch, forceAI=false)

- Nếu có active hoặc batch rỗng, return.
- Tạo AbortController; setBusy true; clear message.
- `for ... of` tuần tự; kiểm tra aborted trước và sau request.
- POST suggest với word/language/context/forceAI, không gửi positions hoặc material ID.
- Cập nhật row theo ID, tăng done, thông báo `Đã xử lý done/batch.length mục trong lượt này`.
- Lỗi: nếu abort thì break; nếu lỗi khác lưu error cho row, báo tạm dừng tại từ, return; không tiếp tục tiêu hao quota.
- Finally reset active và busy. Khi dừng, giữ kết quả đã nhận trong tab.

Stop chỉ abort phía trình duyệt. Server chưa truyền request signal xuyên suốt DB/WiktAPI/LLM; một call đang chạy có thể hoàn tất và tiêu thụ quota. Không quảng cáo là hủy chắc chắn mọi request provider.

### 5.2 Các thao tác UI

| Thao tác | Hành vi |
|---|---|
| Phân tích tự động / tiếp tục | Chọn batch chưa complete, chạy tuần tự |
| Dừng | abort browser request |
| Tra cứu | chạy một target, ưu tiên approved |
| Yêu cầu AI phân tích lại | `forceAI=true`, bypass reuse và shortcut |
| Bỏ qua | replace row với skipped:true, tính đã xử lý |
| Nhập thủ công | tạo item local rỗng, source dictionary |
| Chỉnh sửa | cập nhật item và chuyển source dictionary để cần duyệt lại |
| Xác nhận vào kho tri thức | POST approve, update source approved nếu ok |
| Lọc | all / pending / approved / remaining (bao gồm lỗi chưa có item) |

Danh sách và form hiển thị số vị trí, ngữ cảnh, nguồn, lemma, nghĩa, POS, IPA, accent, example, audio URL, source URL. Audio preview chỉ khi URL bắt đầu https. Không có approval hàng loạt tự động. Không có reject trạng thái bền vững. Reanalysis hoặc skip có thể thay thế local draft chưa lưu; cần cảnh báo UX khi mở rộng.

## 6. Chiến lược giảm AI usage

| Điều kiện | Hành động thực tế |
|---|---|
| Approved khớp exact context | Trả ngay, không Wiki/LLM |
| 1 dictionary candidate và không forceAI | Đưa vào chờ duyệt, không LLM |
| 0 hoặc nhiều candidate | generateJSON dictionary |
| forceAI | Vẫn tra WiktAPI, rồi LLM |
| WiktAPI network/HTTP error khác 404 | 502, dừng batch |
| Groq 429, Gemini còn | fallback |
| Provider không hợp lệ / chưa xác nhận free | chặn hoặc bỏ qua theo config |
| Cả route fail | 429 nếu từng thấy rate limit, còn lại 502 tại API suggest |

Không coi một nghĩa từ điển là chính xác; chỉ tiết kiệm LLM và giao admin kiểm tra. Với T target, K approved hit, W target trong số còn lại có một candidate, số lượt phân tích cần LLM lý thuyết là T-K-W (không forceAI, không lỗi); số request provider có thể cao hơn do retry/fallback. Không có đo lường hit rate thật, quota meter hoặc cost ledger. Một lượt 30 mục có thể gồm tối đa 30 call suggest tuần tự, mỗi call có lookup DB, hai WiktAPI HTTP requests và nhiều attempt LLM khi cần. Giới hạn 30 chỉ phía client, không phải rate limit server.

## 7. Kiểm thử và bằng chứng

Chạy lại tại source V4 trong lần viết tài liệu (Node v22.16.0, tsc 5.8.3):

```bash
bash tests/run.sh
bash tests/run-analysis.sh
```

`run-analysis.sh`: strict tsc riêng `vocabulary-analysis.ts`, target ES2022, commonjs, outDir `.analysis-build`, node --test `analysis.test.cjs`, trap dọn build. Core suite 14/14 PASS; analysis suite 5/5 PASS; tổng 19/19. Không có call API thật.

| Test analysis | Kỳ vọng | Kết quả |
|---|---|---|
| Case and occurrence context preserved | May/may giữ case và marker | PASS |
| Same spelling in different positions stays separate | bank khác context không gộp | PASS |
| French accented words supported | Unicode accents không bị loại | PASS |
| Batch cap and resumption | giới hạn 30, bỏ completed | PASS |
| Punctuation and unsupported tokens excluded | bỏ token không phù hợp | PASS |

Tests dùng synthetic token output, không import normalizer thật. Không có browser test hoặc API/DB integration test trong suite này. Full project build chưa được chạy. Kết quả offline không đủ xác minh production readiness.

### 7.1 Acceptance test chưa thực hiện ở repo thật

- Passage dài >30 target: lượt 1 xử lý tối đa 30, lượt sau bỏ target đã có item/skipped; counts đúng.
- Book nhiều chương: chuyển chương, xử lý chapter ID đúng; approved lookup quay lại khi context không đổi.
- 429: fallback hoạt động nếu Gemini enabled; cả hai lỗi thì dừng; không gọi provider trả phí.
- WiktAPI single candidate: no LLM và chờ duyệt; forceAI bypass shortcut.
- Stop giữa lượt: không gửi thêm target mới, không khẳng định request đang chạy đã hủy.
- Reload/đổi tab: pending mất theo thiết kế hiện tại; không mất approved MongoDB.
- Chỉnh text và language: remount, không dùng row cũ.
- Manual entry, skip, reanalysis lỗi, validation URL, auth.
- Regression: lưu bản nháp/xuất bản, đục lỗ, public hover, audio chương.

## 8. Cài đặt, vận hành và rollback

Tạo branch `feature/automatic-reading-analysis` hoặc branch phù hợp tình trạng repo. Merge bốn file production và hai file test; kiểm tra env V3. Chạy hai test script, `npx tsc --noEmit`, lint/build theo package scripts, `npm run dev`. Mở Admin Reading > chọn chương > Từ vựng AI > Phân tích tự động / tiếp tục. Duyệt item, kiểm tra IPA/audio/source thực tế. Không tự copy toàn bộ patch ghi đè các chỉnh sửa mới hơn trong repo.

Rollback code qua Git; dữ liệu approved là MongoDB collection riêng, không tự xóa. Nếu tắt AI_ENABLED, những target cần LLM lỗi nhưng approved hit hoặc single dictionary candidate có thể vẫn trả dữ liệu. Chưa có migration dữ liệu bắt buộc ở Phase 3.

## 9. Các vấn đề tồn đọng

| Vấn đề | Hệ quả | Hướng xử lý |
|---|---|---|
| Pending chỉ trong local state | Mất khi remount/reload | Persistent review/job state ở phase sau |
| Approve không trả ID và không gắn reading | Học viên chưa dùng approved data | Phase 4 annotation/snapshot |
| Mutable approved upsert | Nghĩa cũ có thể bị ghi đè | Snapshot definition + version/audit |
| Client-side batch cap | Không bảo vệ server khỏi nhiều request | Auth rate limit/quota/job lease |
| Exact context only | Tái sử dụng hạn chế khi câu khác | Semantic retrieval sau khi đủ data |
| Không phrase/lemma detector | Từ biến thể/cụm thành ngữ khó xử lý | NLP/phrase targets và sense model |
| Chưa có Wiktionary direct fallback | Coverage WiktAPI còn hạn chế | Nguồn fallback được kiểm chứng |
| Source/license chưa đầy đủ | Khó audit/audio rights | Provenance theo field |
| Chưa chạy full repo | Nguy cơ type/path/runtime mismatch | Bổ sung file và integration testing |

## 10. Handoff sang Phase 4 — Reading Revision & Annotations (đề xuất, chưa code)

### 10.1 Mục tiêu

ApprovedVocabulary → annotation theo occurrence → ReadingMaterial.draft → ReadingRevision.content snapshot → student renderer → DictionaryWord entry. Mục tiêu học viên hover đúng ngữ cảnh, không gọi LLM; bài cũ không có annotation vẫn live lookup. Chỉ xuất bản definition đã duyệt, không tin client-generated definition.

### 10.2 File cần bổ sung từ repository

1. `lib/reading/normalizer.ts`: xác minh tokenizer, wordIndex, whitespace, tiếng Pháp.
2. `app/api/admin/skills/reading/route.ts`: GET/PUT draft thật, version và serialization.
3. Component/page render Reading phía học viên: cách map token/blank và gọi DictionaryWord.
4. `package.json`, `tsconfig.json`: versions, scripts, alias, typechecking.
5. Helper auth/DB và DTO/mapping draft nếu ở file riêng.

Đã có model ReadingMaterial, ReadingRevision, schema content, public detail, publish route, admin editor và DictionaryWord từ ZIP gốc; không cần gửi lại nếu không thay đổi. Nếu đã sửa, ưu tiên version mới nhất.

### 10.3 Tiêu chí kỹ thuật cần giữ

- Annotation theo chapter.id + wordIndex + surfaceText; định danh tri thức bằng contextKey/approved ID; snapshot definition từ DB, không tin client.
- Server tokenize lại draft chính xác, kiểm tra lang, marker/context và index; vị trí nằm ngoài range hoặc stale text phải từ chối.
- Sửa text/language phải vô hiệu hóa hoặc xác minh lại annotation, không tự map index cũ. Đổi title chương có thể giữ nếu ID/text/lang không đổi.
- Annotation update phải làm tăng draft `__v` và tuân thủ optimistic concurrency; stale update trả 409.
- Publish giữ revisionId `${id}:v${version}` và conditional pointer update. Revision đã publish không bị ảnh hưởng bởi approve/edit knowledge sau đó.
- Public API chỉ trả snapshot của revision đang publish; không trả pending/admin fields. Bài cũ annotation thiếu/rỗng vẫn chạy.
- Renderer giữ blank exercise (không làm lộ đáp án qua hover), keyboard/tap/hover, audio, source attribution. Quyết định UX blank cần kiểm tra theo renderer thực tế.
- Kiểm thử concurrent save/publish, sửa text/language, nhiều occurrence bank, reload draft, revision cũ, auth, data validation, no LLM in student route.

### 10.4 Roadmap sau Phase 4

Phase 5 persistent queue/quota; Phase 6 hoàn thiện student integration nếu chưa xong trong Phase 4; Phase 7 semantic retrieval/Hybrid RAG; Phase 8 Chatbot; Phase 9 Reading/Writing Assessment. Đây là roadmap đã nêu, không phải tính năng đã triển khai. Không cần thay đổi Unified Provider chỉ để thêm annotation.
