# Reading: từ vựng và phân tích bài đọc

Tập hợp kiến trúc, luồng quản trị từ vựng, các giai đoạn phân tích Reading và các ghi chú tích hợp V4/V5.

> Nội dung được giữ theo từng tài liệu nguồn; trạng thái/kết quả trong các báo cáo là theo thời điểm ghi trong chính tài liệu.

## Mục lục tài liệu nguồn

- [PHASE 2 — Reading Dictionary & Admin Vocabulary Review.md](#source-phase-2-reading-dictionary-admin-vocabulary-review-md)
- [PHASE 3 — Automatic Reading Analysis Pipeline.md](#source-phase-3-automatic-reading-analysis-pipeline-md)
- [Phase_00_Audit_Reading_Dictionary.md](#source-phase-00-audit-reading-dictionary-md)
- [READING-ARCHITECTURE-PRODUCTION.md](#source-reading-architecture-production-md)
- [README-V4.md](#source-readme-v4-md)
- [README-V5.md](#source-readme-v5-md)

---

<a id="source-phase-2-reading-dictionary-admin-vocabulary-review-md"></a>

## PHASE 2 — Reading Dictionary & Admin Vocabulary Review

**Tài liệu nguồn:** `PHASE 2 — Reading Dictionary & Admin Vocabulary Review.md`


**Dự án:** Alice Teaching Land | **Baseline:** Reading Pilot V1, cập nhật provider V3 và logic đề xuất V4 | **Trạng thái:** source thử nghiệm đã viết; chưa kiểm thử tích hợp database, auth và browser trên repo đầy đủ.

### 1. Mục tiêu nghiệp vụ

Giáo viên chọn một từ trong bài Reading, xem ngữ cảnh được đánh dấu, truy xuất tri thức đã duyệt hoặc tra WiktAPI, yêu cầu AI chọn/bổ sung nghĩa khi cần. Giáo viên được sửa nghĩa, từ loại, lemma, phiên âm, accent, câu ví dụ, audio và nguồn trước khi xác nhận. Tri thức đã xác nhận lưu MongoDB và có thể tái sử dụng nếu khớp từ, ngôn ngữ và ngữ cảnh.

Đây là Human-in-the-loop. Kết quả được xác nhận không phải là trọng số mới của AI; hệ thống tích lũy dữ liệu và truy xuất lại. Chưa có fine-tuning hoặc vector search. Phase 2 chỉ xác nhận tri thức ở cấp kho dùng chung, chưa gắn nghĩa vào bản published của bài.

### 2. Source map

| File | Trách nhiệm |
|---|---|
| `lib/dictionary/wiktapi.service.ts` | Lookup service dùng chung giữa admin và học viên |
| `lib/reading/vocabulary-types.ts` | Shared DTO, không chứa server secret |
| `src/models/ApprovedVocabulary.ts` | Model MongoDB |
| `lib/ai/modules/reading-dictionary/knowledge.ts` | contextKey, findApproved, approve |
| `lib/ai/modules/reading-dictionary/suggest.ts` | WiktAPI candidates, LLM prompt, validator |
| `app/api/admin/skills/reading/vocabulary/suggest/route.ts` | API đề xuất admin |
| `app/api/admin/skills/reading/vocabulary/approve/route.ts` | API xác nhận admin |
| `app/api/skills/reading/dictionary/route.ts` | Public live lookup; không gọi AI |
| `components/admin/skills/reading/VocabularyPanel.tsx` | UI từ vựng, được mở rộng ở Phase 3 |
| `components/admin/skills/reading/reading-admin.tsx` | Tab vocabulary tích hợp vào editor |
| `components/skills/reading/DictionaryWord.tsx` | UI tra từ và mode entry; chưa nối revision |

`provider.ts/config.ts/types.ts` của Phase 1 là dependency backend. Các dependency sẵn có từ Alice: `getCurrentSessionUser`, `connectToDatabase`, tokenizer, React, Next.js, Mongoose. Không thêm SDK AI riêng.

### 3. Contracts dữ liệu thực tế

```ts
export type ReadingLanguage = 'en' | 'fr';
export type VocabularyDefinition = {
  language: ReadingLanguage;
  meaningVi: string;
  partOfSpeechVi: string;
  ipa: string;
  accent: string;
  audioUrl: string;
  example?: string;
  sourceUrl: string;
};
export type VocabularySuggestion = {
  lemma: string;
  definition: VocabularyDefinition;
  aiProvider?: 'groq' | 'gemini' | 'openai';
  aiModel?: string;
  source: 'dictionary' | 'ai' | 'approved';
};
export type VocabularyAnnotation = {
  wordIndex: number;
  surfaceText: string;
  definition: VocabularyDefinition;
};
```

`VocabularyAnnotation` mới là type chuẩn bị, không có persistence trong V4. Không nhầm `VocabularyDefinition` với mọi field của schema Reading gốc. Chưa có field riêng cho example translation, license, provenance theo từng field, version hoặc reviewer trong model pilot.

### 4. Kho tri thức ApprovedVocabulary

Mongoose schema gồm `_id` string, language enum en/fr, word, context, lemma, definition nested. `meaningVi`, `partOfSpeechVi` bắt buộc; IPA, accent, audioUrl, example, sourceUrl tùy chọn ở DB. `timestamps: true`, index `{ language: 1, lemma: 1 }`. Schema export dùng `mongoose.models.ApprovedVocabulary ?? mongoose.model(...)` để tránh đăng ký model lặp.

Ví dụ minh họa (không phải dữ liệu thật):

```json
{
  "language": "en",
  "word": "bank",
  "lemma": "bank",
  "context": "We sat on the [[bank]] of the river.",
  "definition": {
    "meaningVi": "Bờ sông",
    "partOfSpeechVi": "Danh từ",
    "ipa": "/bæŋk/",
    "accent": "",
    "example": "They walked along the river bank.",
    "audioUrl": "",
    "sourceUrl": ""
  }
}
```

`contextKey` thực tế:

```ts
createHash('sha256').update(JSON.stringify([
  language,
  word.normalize('NFC'),
  context.normalize('NFC').replace(/\s+/g, ' ').trim()
])).digest('hex');
```

- Giữ case; phân biệt May/may. Normalize Unicode và whitespace; không normalize lemma thành key.
- Context chứa marker `[[word]]` tại occurrence. Cùng chữ khác context tạo khóa khác.
- `findApproved` truy vấn trực tiếp by ID, dựng definition có language và các chuỗi mặc định rỗng, source approved.
- `approve` bỏ language lặp trong nested definition, gọi `updateOne({_id:key}, {$set:{word,language,context,lemma,definition}}, {upsert:true,runValidators:true})`.
- Cùng key có thể bị ghi đè bởi lần duyệt sau. Không có version lịch sử/reviewer hoặc ID trả về cho client. Điều này là blocker cho snapshot và audit nâng cao, không phải immutable knowledge base.
- Index language/lemma chuẩn bị cho retrieval tương lai; chưa được dùng cho semantic hoặc keyword ranking trong findApproved.

### 5. WiktAPI service

`lookupDictionary(word,language)` truy vấn full và definitions song song. 12s timeout, revalidate 86400. Lọc định nghĩa đúng lang_code và có POS/glosses. Sử dụng `senseKey` trên toàn bộ glosses để đối chiếu full entries và definitions; chỉ lấy pronunciations khi có duy nhất một match ở cả hai tập. Chỉ lấy audio URL HTTPS từ mp3_url/ogg_url; tạo audioSourceUrl Commons nếu có sound.audio. Kết quả trả `{entries,sourceUrl}`; sourceUrl trỏ Wiktionary tiếng Việt theo word.

Không có truy vấn MediaWiki trực tiếp. Đường dẫn Wiktionary chỉ là nguồn tham khảo, không phải bằng chứng dữ liệu đã được lấy trực tiếp từ trang. Các trường glosses được đặt tên meaningVi trong code nhưng cần kiểm tra ngôn ngữ/nội dung thực tế. AudioSourceUrl từ service hiện chưa được giữ trong VocabularyDefinition của pilot.

### 6. Luồng đề xuất ở V4 (kế thừa Phase 2)

```mermaid
flowchart TD
 A[POST suggest] --> B[Auth + input validation]
 B --> C{forceAI?}
 C -- Không --> D[findApproved]
 D -- Khớp --> E[Return approved]
 D -- Không khớp --> F[WiktAPI]
 C -- Có --> F
 F -- API error --> G[502]
 F -- Một ứng viên và không forceAI --> H[Return dictionary candidate]
 F -- Không / nhiều ứng viên hoặc forceAI --> I[generateJSON dictionary]
 I --> J[Groq hoặc Gemini]
 J --> K[Validate output]
 K --> L[Return AI suggestion]
 H --> M[Admin review]
 L --> M
 M --> N[POST approve]
 N --> O[MongoDB upsert]
```

#### 6.1 Prompt và validation

Ứng viên lấy từ `entries.flatMap(entry.senses)` có nghĩa, POS, ví dụ, pronunciations; tối đa 30. Prompt yêu cầu AI đóng vai biên tập từ điển Anh/Pháp, xem input là dữ liệu, chọn target được đánh dấu, trả JSON gồm `lemma`, `meaningVi`, `partOfSpeechVi`, `example`, `candidateIndex` (zero-based hoặc null). Không tự tạo IPA/audio/URL; nghĩa và POS bằng tiếng Việt; giáo viên duyệt.

Validator kiểm tra object, string khác rỗng, lemma/POS tối đa 100, nghĩa/example tối đa 1000, candidateIndex null hoặc integer hợp lệ. Nếu candidate được chọn, chỉ gắn IPA/accent/audio khi có duy nhất một pronunciation; sourceUrl từ dictionary. Không có pronunciation thì để rỗng. `aiProvider` và `aiModel` từ AIResult.

V1/V3 thường gọi LLM sau lookup. V4 thêm shortcut một ứng viên, chuyển chờ duyệt không gọi AI; lemma mặc định word, POS có thể là mã nguồn từ điển chưa dịch. Trường hợp nhiều ứng viên vẫn cần đối chiếu ngữ nghĩa; candidateIndex hợp lệ không chứng minh meaningVi do AI viết đúng với candidate.

#### 6.2 API suggest

`POST /api/admin/skills/reading/vocabulary/suggest`

```json
{"word":"May","language":"en","context":"I may visit Paris in [[May]].","forceAI":false}
```

- 401 nếu không có session; 403 nếu role khác admin.
- Word <=100 ký tự, chữ Unicode/mark/space/apostrophe/dot/hyphen và ít nhất một chữ; lang en/fr; context <=4000, phải chứa marker chính xác.
- `forceAI === true` bypass approved lookup và single-candidate shortcut, nhưng vẫn tra WiktAPI; không có nghĩa là bypass dictionary outage.
- 200 `{item: VocabularySuggestion}` no-store.
- 400 input invalid; 429 AI_RATE_LIMITED; 502 các lỗi xử lý còn lại.
- Request không mang materialId/chapterId/version; server chưa xác minh context thuộc một draft thật.

#### 6.3 API approve

`POST /api/admin/skills/reading/vocabulary/approve`

```json
{"word":"May","language":"en","context":"I may visit Paris in [[May]].","lemma":"May","definition":{"meaningVi":"Tháng Năm","partOfSpeechVi":"Danh từ riêng","ipa":"/meɪ/","accent":"","audioUrl":"","example":"My birthday is in May.","sourceUrl":""}}
```

Auth giống suggest. Word/lemma/POS/meaning/context required; giới hạn độ dài; IPA/accent tối đa 200; example 1000; URL rỗng hoặc bắt đầu https:// và <=2000. Context hiện chỉ kiểm `includes(word)`, yếu hơn marker check ở suggest. Server lấy language từ body, không tin language nested. 200 `{ok:true}`, 400 dữ liệu lỗi, 500 không lưu được. Không tự gọi AI ở approve.

Điểm cần sửa trước production: validate URL bằng URL parser/allowlist khi phù hợp; kiểm tra marker và occurrence server-side; xác minh draft/version; ghi reviewer/provenance; rate limit; chuẩn hóa input; không dùng client payload làm chứng cứ annotation. HTTPS không đảm bảo audio đúng từ, an toàn hay có quyền sử dụng.

#### 6.4 Public dictionary

`GET /api/skills/reading/dictionary?word=May&lang=en`. Validate tương tự, NFC + trim; 200 lookup result kể cả entries rỗng, 400 invalid, 502 upstream lỗi. Không đọc approved store hoặc gọi LLM. Đây là fallback live lookup cần giữ cho bài cũ; không giả định học viên đã nhận dữ liệu được duyệt từ MongoDB.

### 7. Giao diện Admin

`EditorTab` mở rộng từ content/blanks/preview sang vocabulary. `VocabularyPanel` nhận text chương và language. V4 mount key `JSON.stringify([chapter.id,chapter.text,form.language])`: đổi chương/text/language làm remount. Khi chọn từ, hiển thị context, đề xuất, nguồn, các input chỉnh sửa, audio nếu https. Nút xác nhận chỉ bật nếu nghĩa và POS không rỗng, chưa ở source approved. Khi sửa một item đã duyệt, UI chuyển source dictionary (chưa duyệt), cần approve lại. Lưu thành công cập nhật local source approved và thông báo chưa gắn revision.

V4 có thêm filter, manual input, skip, reanalysis và batch (xem Phase 3). Manual input có source dictionary trong type hiện hành, vì chưa có source manual riêng; đây là giới hạn provenance cần sửa nếu mở rộng audit.

### 8. Quality assurance và bảo mật

Các test cần thực hiện trên repo thật (chưa được báo cáo PASS):

| Case | Kỳ vọng |
|---|---|
| User chưa login / user thường | 401 / 403 cả hai admin route |
| May/may | Hai key/context khác, nghĩa phù hợp |
| bank finance / river | Không dùng chung nghĩa sai |
| went, allé, expressions | AI đề xuất có thể hỗ trợ, chưa có lemmatizer chuyên dụng |
| WiktAPI không có entry | LLM có thể đề xuất, admin duyệt |
| WiktAPI lỗi kết nối | 502, không tự coi từ không tồn tại |
| JSON không hợp lệ | fallback ở core; không lưu tự động |
| Thiếu audio/IPA | trống, không bịa đường dẫn |
| Approve và lookup lại context | source approved, không gọi Wiki/LLM |
| Edit đã approved | yêu cầu approve lại; kiểm tra ảnh hưởng bản ghi cùng key |
| Reload | approved lưu DB; pending chưa bền vững |
| Public hover | lookup cũ vẫn hoạt động; không gọi LLM |

Cần coi text bài đọc và dictionary candidates là untrusted data; prompt không đủ để chống mọi injection. Không cho LLM truy cập secret hoặc quyền DB. Admin chịu trách nhiệm nội dung; kiểm tra license/attribution văn bản, audio trước phân phối; không tự động tái sử dụng mọi kết quả cho fine-tuning.

### 9. Giới hạn và bàn giao

Phase 2 không có dedicated test suite integration riêng; 14 core tests chỉ kiểm hạ tầng, 5 analysis tests chỉ kiểm target/batch. Không được lấy tổng 19 PASS để tuyên bố MongoDB/approval/hover đã test thật. Các file auth/DB, normalizer và repo đầy đủ còn thiếu.

Tiếp theo Phase 3: phân tích theo lượt từ toàn chương. Phase 4: approve phải liên kết `materialId + chapterId + wordIndex + surfaceText + contextKey + draftVersion`; server đọc draft và tính lại context, chỉ lấy definition đã duyệt, snapshot vào revision, tăng version khi annotation đổi. Những field đó là proposal, chưa có trong API hiện tại. Không publish pending items và không lấy kho mutable mỗi hover của phiên bản cũ.

---

<a id="source-phase-3-automatic-reading-analysis-pipeline-md"></a>

## PHASE 3 — Automatic Reading Analysis Pipeline

**Tài liệu nguồn:** `PHASE 3 — Automatic Reading Analysis Pipeline.md`


**Dự án:** Alice Teaching Land | **Baseline:** Alice AI Core V4 | **Trạng thái:** đã viết bản interactive batch pilot; 5/5 test analysis và 14/14 test core offline đạt; chưa production integration.

### 1. Mục tiêu và phạm vi

V3 cho phép giáo viên phân tích từng từ. Với bài dài hoặc sách nhiều chương, công việc chọn từng từ tốn thời gian. Phase 3 tự xây danh sách mục phân tích từ toàn chương, xử lý theo lượt tối đa 30 mục, giữ tiến độ trong tab, ưu tiên approved knowledge, giảm gọi LLM khi WiktAPI chỉ có một nghĩa ứng viên. Giáo viên vẫn phải xác nhận tất cả tri thức mới.

Quyết định có chủ đích: **không tự gọi AI khi upload/typing**. Giáo viên chủ động bấm nút để tránh lãng phí token trong lúc sửa bài. Đây không phải batch API của nhà cung cấp, không phải worker chạy nền, không phải persistent queue. Không có AI tự publish.

### 2. Source map và migration V3 → V4

| Path | Thay đổi |
|---|---|
| `lib/reading/vocabulary-analysis.ts` | Mới: target extraction/grouping/batch selection |
| `components/admin/skills/reading/VocabularyPanel.tsx` | Sửa: batch UI, stop/resume, filters, manual, forceAI |
| `lib/ai/modules/reading-dictionary/suggest.ts` | Sửa: shortcut một dictionary candidate |
| `app/api/admin/skills/reading/vocabulary/suggest/route.ts` | Sửa: forceAI, giữ auth/validation |
| `tests/analysis.test.cjs` | Mới: 5 tests |
| `tests/run-analysis.sh` | Mới: strict compile và chạy tests |

Giữ nguyên `provider.ts`, `config.ts`, `types.ts`, `knowledge.ts`, `ApprovedVocabulary.ts`, approve route, public dictionary, `reading-admin.tsx` V3 và normalizer dự án. Không yêu cầu env mới hoặc collection mới. Nếu chưa tích hợp V3, V4 là full patch nhưng không phải full repository. Không cài lần lượt V1/V2/V3/V4.

### 3. Data contract và thuật toán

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

#### 3.1 buildAnalysisTargets

1. Duyệt token theo thứ tự.
2. Bỏ token có wordIndex null, không có chữ Unicode, có ký tự ngoài regex `^[\p{L}\p{M} '’.-]+$`, hoặc dài >100.
3. Lấy window token từ `max(0,i-24)` đến trước `i+25` (tối đa 49 token gồm target); đánh dấu `[[value]]` ở đúng token i, nối `.join('')` để giữ chuỗi tokenizer cung cấp.
4. Bỏ context >4000 ký tự.
5. Tạo ID JSON array gồm word NFC và context NFC, gộp whitespace và trim. Không lowercase.
6. Nếu ID đã có trong Map, thêm wordIndex vào positions; nếu chưa có, tạo target giữ tokenIndex và word/context ban đầu.
7. Trả Map values theo thứ tự xuất hiện.

Đây là exact marked-window grouping, không phải semantic matching, sentence boundary detection hay NLP lemmatization. Một từ có thể có nhiều target nếu window khác nhau. Hai occurrence cùng spelling có thể được gộp chỉ khi marked context giống hệt sau normalize. Không tự chọn danh sách từ khó theo CEFR; mọi token hợp lệ đều là ứng viên, admin có thể skip.

#### 3.2 selectBatch

```ts
return targets.filter(t => !completed.has(t.id))
  .slice(0, Math.max(0, Math.min(ANALYSIS_LIMIT, limit)));
```

Mỗi lượt chọn tối đa 30 ID chưa complete. UI tính completed từ rows có item hoặc skipped. Pending review vẫn được tính đã phân tích; approved là trạng thái riêng. Item lỗi chưa có dữ liệu không complete. Nếu reanalysis thất bại nhưng item cũ vẫn tồn tại thì row có thể vừa có item vừa có error, cần kiểm thử UX.

#### 3.3 Ví dụ phân biệt ngữ cảnh

- `I [[may]] visit Paris in May.` → có thể.
- `I may visit Paris in [[May]].` → tháng Năm.
- `We sat on the [[bank]] of the river.` → bờ sông.
- `I deposited money in the [[bank]].` → ngân hàng.

Đây là kết quả nghĩa mong đợi, không phải output API đã đo. Marker ở vị trí khác nhau tạo key khác. Window thực tế có thể bao gồm nhiều câu và punctuation; không cắt chính xác theo ví dụ câu ngắn.

### 4. Luồng xử lý end-to-end hiện tại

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

### 5. UI state và lifecycle

`VocabularyPanel` là client component. `useMemo` tính tokens/targets; `rows: Record<string, Row>` với Row gồm item/error/skipped. `selected` giữ target ID; `busy` ngăn thao tác đồng thời; `message` thông báo progress; `filter` all/pending/approved/remaining; `active` ref lưu AbortController. Cleanup unmount abort active request.

Editor truyền `key=JSON.stringify([chapter.id,chapter.text,form.language])`. Mọi lần remount do đổi chương/text/language hoặc rời tab làm mất local rows. Approved store vẫn còn. Khi phân tích lại cùng context, API có thể lấy approved. Không tự hydrate mọi row khi mount.

#### 5.1 run(batch, forceAI=false)

- Nếu có active hoặc batch rỗng, return.
- Tạo AbortController; setBusy true; clear message.
- `for ... of` tuần tự; kiểm tra aborted trước và sau request.
- POST suggest với word/language/context/forceAI, không gửi positions hoặc material ID.
- Cập nhật row theo ID, tăng done, thông báo `Đã xử lý done/batch.length mục trong lượt này`.
- Lỗi: nếu abort thì break; nếu lỗi khác lưu error cho row, báo tạm dừng tại từ, return; không tiếp tục tiêu hao quota.
- Finally reset active và busy. Khi dừng, giữ kết quả đã nhận trong tab.

Stop chỉ abort phía trình duyệt. Server chưa truyền request signal xuyên suốt DB/WiktAPI/LLM; một call đang chạy có thể hoàn tất và tiêu thụ quota. Không quảng cáo là hủy chắc chắn mọi request provider.

#### 5.2 Các thao tác UI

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

### 6. Chiến lược giảm AI usage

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

### 7. Kiểm thử và bằng chứng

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

#### 7.1 Acceptance test chưa thực hiện ở repo thật

- Passage dài >30 target: lượt 1 xử lý tối đa 30, lượt sau bỏ target đã có item/skipped; counts đúng.
- Book nhiều chương: chuyển chương, xử lý chapter ID đúng; approved lookup quay lại khi context không đổi.
- 429: fallback hoạt động nếu Gemini enabled; cả hai lỗi thì dừng; không gọi provider trả phí.
- WiktAPI single candidate: no LLM và chờ duyệt; forceAI bypass shortcut.
- Stop giữa lượt: không gửi thêm target mới, không khẳng định request đang chạy đã hủy.
- Reload/đổi tab: pending mất theo thiết kế hiện tại; không mất approved MongoDB.
- Chỉnh text và language: remount, không dùng row cũ.
- Manual entry, skip, reanalysis lỗi, validation URL, auth.
- Regression: lưu bản nháp/xuất bản, đục lỗ, public hover, audio chương.

### 8. Cài đặt, vận hành và rollback

Tạo branch `feature/automatic-reading-analysis` hoặc branch phù hợp tình trạng repo. Merge bốn file production và hai file test; kiểm tra env V3. Chạy hai test script, `npx tsc --noEmit`, lint/build theo package scripts, `npm run dev`. Mở Admin Reading > chọn chương > Từ vựng AI > Phân tích tự động / tiếp tục. Duyệt item, kiểm tra IPA/audio/source thực tế. Không tự copy toàn bộ patch ghi đè các chỉnh sửa mới hơn trong repo.

Rollback code qua Git; dữ liệu approved là MongoDB collection riêng, không tự xóa. Nếu tắt AI_ENABLED, những target cần LLM lỗi nhưng approved hit hoặc single dictionary candidate có thể vẫn trả dữ liệu. Chưa có migration dữ liệu bắt buộc ở Phase 3.

### 9. Các vấn đề tồn đọng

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

### 10. Handoff sang Phase 4 — Reading Revision & Annotations (đề xuất, chưa code)

#### 10.1 Mục tiêu

ApprovedVocabulary → annotation theo occurrence → ReadingMaterial.draft → ReadingRevision.content snapshot → student renderer → DictionaryWord entry. Mục tiêu học viên hover đúng ngữ cảnh, không gọi LLM; bài cũ không có annotation vẫn live lookup. Chỉ xuất bản definition đã duyệt, không tin client-generated definition.

#### 10.2 File cần bổ sung từ repository

1. `lib/reading/normalizer.ts`: xác minh tokenizer, wordIndex, whitespace, tiếng Pháp.
2. `app/api/admin/skills/reading/route.ts`: GET/PUT draft thật, version và serialization.
3. Component/page render Reading phía học viên: cách map token/blank và gọi DictionaryWord.
4. `package.json`, `tsconfig.json`: versions, scripts, alias, typechecking.
5. Helper auth/DB và DTO/mapping draft nếu ở file riêng.

Đã có model ReadingMaterial, ReadingRevision, schema content, public detail, publish route, admin editor và DictionaryWord từ ZIP gốc; không cần gửi lại nếu không thay đổi. Nếu đã sửa, ưu tiên version mới nhất.

#### 10.3 Tiêu chí kỹ thuật cần giữ

- Annotation theo chapter.id + wordIndex + surfaceText; định danh tri thức bằng contextKey/approved ID; snapshot definition từ DB, không tin client.
- Server tokenize lại draft chính xác, kiểm tra lang, marker/context và index; vị trí nằm ngoài range hoặc stale text phải từ chối.
- Sửa text/language phải vô hiệu hóa hoặc xác minh lại annotation, không tự map index cũ. Đổi title chương có thể giữ nếu ID/text/lang không đổi.
- Annotation update phải làm tăng draft `__v` và tuân thủ optimistic concurrency; stale update trả 409.
- Publish giữ revisionId `${id}:v${version}` và conditional pointer update. Revision đã publish không bị ảnh hưởng bởi approve/edit knowledge sau đó.
- Public API chỉ trả snapshot của revision đang publish; không trả pending/admin fields. Bài cũ annotation thiếu/rỗng vẫn chạy.
- Renderer giữ blank exercise (không làm lộ đáp án qua hover), keyboard/tap/hover, audio, source attribution. Quyết định UX blank cần kiểm tra theo renderer thực tế.
- Kiểm thử concurrent save/publish, sửa text/language, nhiều occurrence bank, reload draft, revision cũ, auth, data validation, no LLM in student route.

#### 10.4 Roadmap sau Phase 4

Phase 5 persistent queue/quota; Phase 6 hoàn thiện student integration nếu chưa xong trong Phase 4; Phase 7 semantic retrieval/Hybrid RAG; Phase 8 Chatbot; Phase 9 Reading/Writing Assessment. Đây là roadmap đã nêu, không phải tính năng đã triển khai. Không cần thay đổi Unified Provider chỉ để thêm annotation.

---

<a id="source-phase-00-audit-reading-dictionary-md"></a>

## PHASE 0 — Audit Reading & Dictionary

**Tài liệu nguồn:** `Phase_00_Audit_Reading_Dictionary.md`


**Dự án:** Alice Teaching Land | **Phạm vi:** Reading tiếng Anh và tiếng Pháp | **Mốc bàn giao:** trước Phase 4, 27/11/2026 (theo lịch sử dự án).

**Trạng thái:** đã rà soát source được cung cấp; chưa xác minh end-to-end trong repository đầy đủ. Tài liệu này là hồ sơ kỹ thuật và ngữ cảnh bàn giao cho lập trình viên hoặc AI tiếp tục dự án.

### 1. Bối cảnh và mục tiêu

Alice Teaching Land là website học ngoại ngữ. Reading không chỉ cung cấp văn bản đọc mà còn hỗ trợ tra cứu khi học viên gặp từ khó. Yêu cầu ban đầu: hover trên desktop, tap/click trên thiết bị cảm ứng và hiển thị nghĩa tiếng Việt, loại từ, IPA, ví dụ, audio nếu có. Website đã có WiktAPI và UI từ điển. Một số từ không tìm thấy qua API nhưng có trên Wiktionary; một số từ đa nghĩa cần ngữ cảnh để chọn đúng nghĩa. Ví dụ `May` (tháng Năm) và `may` (có thể), `bank` (ngân hàng hoặc bờ sông).

Mục tiêu dài hạn: chuyển phần lớn công việc tra cứu sang lúc giáo viên chuẩn bị bài, AI bổ sung dữ liệu còn thiếu, giáo viên kiểm tra và xác nhận, sau đó tái sử dụng tri thức. Không gọi LLM trực tiếp khi học viên hover. AI Core phải tái sử dụng cho Chatbot và Assessment. Ưu tiên miễn phí, không tự chuyển sang dịch vụ trả phí. Giữ nguyên hệ thống quản lý bản nháp/xuất bản hiện có.

### 2. Nguồn kiểm tra và mức độ xác minh

- ZIP Reading gốc của người dùng (`thư mục không có tiêu đề.zip`): 10 file source nghiệp vụ; bỏ qua metadata `__MACOSX`.
- Source `provider.ts` Chín Rồng trong `Markdown đã dán (1)(20261126-171341).md`: tham khảo cho Phase 1, không phải source Reading.
- Các bản patch Pilot V1, Multi-Provider V2, Unified V3, Automatic Reading V4 đã tạo trong cuộc trò chuyện.
- V4 là baseline tích hợp mới nhất của bộ tài liệu; không coi patch là repository đã deploy.
- Không có response thực tế của từ bị lỗi, không có thông tin billing hoặc API key mới. Không kiểm tra mạng thật trong lần lập tài liệu này.

### 3. Inventory source Reading gốc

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

### 4. Kiến trúc dữ liệu đã tồn tại

#### 4.1 ReadingMaterial

- `_id`: string, mặc định UUID.
- `draft`: dùng `readingContentSchema`, bắt buộc.
- `publishedRevisionId`: string hoặc null, tham chiếu `ReadingRevision`.
- `timestamps: true`, `optimisticConcurrency: true`, index `updatedAt: -1`.
- Mọi chỉnh sửa nội dung của admin thuộc draft, không nên thay đổi revision cũ.

#### 4.2 ReadingRevision

- `_id`: string; model có default UUID, nhưng publish route chủ động dùng `${id}:v${version}`.
- `materialId`, `content`, `publishedAt` có `immutable: true`.
- `versionKey: false`; index `{ materialId: 1, publishedAt: -1 }`.
- Validate: mỗi chương phải có text khi publish; nếu kind book, mỗi chương cần title.
- Revision content dùng chung schema với draft. Đây là điểm thuận lợi để snapshot annotation ở Phase 4. Không coi `immutable` là bảo mật tuyệt đối trước mọi cách ghi trực tiếp vào database.

#### 4.3 ReadingContent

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

#### 4.4 Luồng publish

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

### 5. Live Dictionary hiện tại

`DictionaryWord.tsx` có hai chế độ đầu vào loại trừ lẫn nhau:

```ts
type Props = { children: ReactNode } & (
  | { entry: ReadingDefinition; word?: never; language?: never }
  | { entry?: never; word: string; language: Language }
);
```

Mode `entry` hiển thị định nghĩa đã chuẩn bị, mode `word/language` thực hiện live lookup. Component hỗ trợ tương tác chuột, bàn phím, click/tap, trạng thái loading/error, các nghĩa, phiên âm và nguồn. Vì đã có mode entry nên Phase 4 chỉ cần cung cấp đúng dữ liệu cho renderer, không cần thay UI từ đầu. V4 chưa thay renderer học viên thực tế.

#### 5.1 WiktAPI contract

- Base URL dùng trong code: `https://api.wiktapi.dev/v1/vi/word`.
- `vi` là edition; `lang=en|fr` là ngôn ngữ từ.
- Query cả `/word/{word}?lang=...` và `/word/{word}/definitions?lang=...`.
- Lọc `lang_code` đúng ngôn ngữ, yêu cầu `pos`, yêu cầu có `glosses` khác rỗng.
- Giữ chữ hoa/thường; chuẩn hóa Unicode NFC ở public route.
- Trích ví dụ đầu tiên có text; ghép audio/IPA chỉ khi xác định được bản ghi tương ứng duy nhất theo nhóm glosses.
- Timeout service 12 giây; Next.js `revalidate: 86400`; đây là cấu hình cache, không phải bằng chứng upstream luôn có dữ liệu mới.
- HTTP 404 upstream tương ứng nguồn không có dữ liệu; lỗi HTTP khác được ném ra và public route trả 502. Public route có thể trả 200 với `entries: []` khi không tìm thấy mục hợp lệ.

#### 5.2 Phân tích nguyên nhân

| Hiện tượng | Điều đã biết | Điều phải kiểm tra thêm |
|---|---|---|
| Wiki có nhưng API thiếu | API response được lọc theo ngôn ngữ/POS/glosses | Raw response, edition, coverage, độ mới dữ liệu |
| May/may | Không gửi ngữ cảnh trong live lookup | Hai response thực tế và chính xác của glosses |
| went/go, biến thể tiếng Pháp | Chưa có lemmatization được xác minh | Lemma fallback và inflection |
| bank nhiều nghĩa | Live lookup nhận word/lang, không nhận occurrence | Chọn nghĩa theo câu/đoạn |
| Thiếu IPA/audio | Parser chỉ ghép âm khi xác định duy nhất | Kiểm tra nguồn, accent, license |
| API lỗi mạng | Khác với không tìm thấy từ | Không coi outage là missing entry |

Không kết luận mọi lỗi là do AI không hiểu ngữ cảnh. Live WiktAPI là dịch vụ lookup; coverage, parser, case và morphology là các bài toán độc lập với WSD (Word Sense Disambiguation).

### 6. Quyết định thiết kế sau audit

1. Dictionary-first: tận dụng WiktAPI và nguồn đã duyệt; Wiktionary trực tiếp là fallback dự kiến, chưa implement đến V4.
2. Human-in-the-loop: dữ liệu AI chỉ là đề xuất; không tự xuất bản.
3. Exact-context reuse trước semantic search; không coi cùng chữ là cùng nghĩa.
4. Unified AI Provider: một provider.ts, config.ts, types.ts; nghiệp vụ riêng trong modules.
5. Snapshot: annotation nằm trong published revision để học viên không nhận nghĩa thay đổi bất ngờ từ kho mutable.
6. Free-tier-first: Groq chính, Gemini fallback; OpenAI chưa triển khai. Chi phí 0 là mục tiêu, không phải bảo đảm.
7. Modular monolith trước microservice. Hosting website/API linh hoạt; Home Server và storage không bị thay đổi bởi patch AI.

### 7. Phạm vi giữ lại và không làm

Giữ: editor, blankPositions, versioning, MongoDB, authentication, public lookup, UI DictionaryWord. Không sao chép prompt tư vấn thép, pricing engine, crawler, demo mode Chín Rồng. Không huấn luyện trọng số LLM; chưa thêm embedding, vector index, persistent queue hoặc tự động publish. Không thay đổi mô hình Local-first Hybrid Storage của Alice.

### 8. Checklist xác minh ở repository thực tế

- [ ] Xác định đúng file paths và alias `@/`.
- [ ] Kiểm tra API draft GET/PUT thực tế, serialization và version contract.
- [ ] Lấy raw response WiktAPI cho May/may, bank, went, từ Pháp có dấu; không ghi API key.
- [ ] Kiểm tra UI hover/tap/keyboard, audio có URL hợp lệ và trạng thái lỗi.
- [ ] Kiểm tra passage/book, đổi chương, blankPositions, revision pointer.
- [ ] Kiểm tra người dùng thường không gọi được API admin.
- [ ] Chạy typecheck, lint, build và regression test trên repo đầy đủ.

### 9. Bàn giao sang Phase 1–4

Phase 1 xây hạ tầng AI; Phase 2 xây từ vựng và review; Phase 3 tự động phân tích chương theo lượt; Phase 4 dự kiến nối approved vocabulary vào draft/revision/renderer. Các file còn thiếu: `lib/reading/normalizer.ts`, `app/api/admin/skills/reading/route.ts` (GET/PUT), renderer phía học viên, `package.json`, `tsconfig.json`, helper auth/DB và DTO nếu riêng. Không ghi đè file chưa xem. Phase 4 phải giữ hành vi bài cũ không annotation và cơ chế concurrency hiện tại.

---

<a id="source-reading-architecture-production-md"></a>

## Kiến trúc Reading: luồng hiện tại và định hướng production

**Tài liệu nguồn:** `READING-ARCHITECTURE-PRODUCTION.md`


**Cập nhật:** 29/11/2026
**Phạm vi:** quản trị nội dung Reading, từ vựng và AI, xuất bản, trải nghiệm học viên, audio và lưu trữ.
**Cách đọc:** “Đang có” mô tả hành vi thấy trong source hiện tại; “Đề xuất” là hướng phát triển, chưa mặc định đã được triển khai.

### 1. Tóm tắt kiến trúc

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

### 2. Bản đồ dữ liệu và lưu trữ hiện tại

| Dữ liệu | Nơi lưu | Nội dung / mục đích | Đặc tính |
|---|---|---|---|
| Bài Reading | MongoDB `ReadingMaterial` | Draft, chương, `draftVocabulary`, con trỏ revision đã publish, `archived` | Một document cho mỗi bài; `__v` và optimistic concurrency |
| Bản đã xuất bản | MongoDB `ReadingRevision` | Snapshot content tại thời điểm publish | Tách khỏi draft; ID dạng `${materialId}:v${version}` |
| Tri thức đã duyệt | MongoDB `ApprovedVocabulary` | Nghĩa theo ngôn ngữ, từ, ngữ cảnh đã đánh dấu, lemma và provenance | Khóa `_id` SHA-256 của ngôn ngữ/từ/ngữ cảnh đã chuẩn hóa; upsert có thể cập nhật cùng khóa |
| Lô phân tích | MongoDB `ReadingVocabularyBatch` | Material/chapter, language, fingerprint nội dung, trạng thái, lease worker | Unique identity theo nội dung và generation |
| Mục trong lô | MongoDB `ReadingVocabularyItem` | Candidate, snapshot WiktAPI, AI suggestion, review status, retry/lease, vị trí đã attach | Index unique `(batchId, contextKey)`; phân trang review |
| Audio câu | R2 + MongoDB collection `reading_sentence_audio` | WAV trong R2; manifest ánh xạ identity câu sang object key | Object key theo SHA-256 nội dung audio; URL ký có hạn 5 phút |
| Audio từ phát âm | Dịch vụ ngoài hoặc TTS phía trình duyệt | WiktAPI audio URL, Piper hoặc browser voice | Không phải toàn bộ âm thanh đều được lưu vào kho của ứng dụng |

#### 2.1 Draft, revision và xuất bản

1. Admin đọc danh sách qua `GET /api/admin/skills/reading` và lưu bằng `PUT` cùng route.
2. Server kiểm tra role, cấu trúc chương, URL audio, blank position; bài đã tồn tại phải gửi đúng `version`.
3. Mongoose optimistic concurrency ngăn tab cũ ghi đè bản mới; xung đột trả `409`.
4. Khi publish, server kiểm tra version, lấy các annotation còn khớp văn bản, tạo snapshot `ReadingRevision`, sau đó CAS con trỏ `publishedRevisionId`.
5. Học viên chỉ đọc revision đang được trỏ tới qua `/api/skills/reading` và `/api/skills/reading/[id]`; definition đã snapshot không đổi theo lần chỉnh sửa kho từ vựng về sau.

Ưu điểm là học viên không nhìn thấy draft và revision có tính tái lập. Nếu draft thay đổi giữa lúc tạo snapshot và cập nhật con trỏ, publish trả conflict; revision không được trỏ tới có thể còn lại để dọn theo chính sách retention.

#### 2.2 Phân tích và duyệt từ vựng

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

#### 2.3 Học viên tra cứu

- API danh sách chỉ lấy bài có `publishedRevisionId` và đọc metadata từ revision đang được publish.
- Trang chi tiết đọc đúng snapshot, bao gồm annotations và blank positions.
- Renderer dùng `wordIndex + surfaceText + language` để chọn annotation; nếu khớp duy nhất thì hiển thị dictionary entry đã snapshot. Nếu không có annotation hợp lệ, `DictionaryWord` fallback sang live WiktAPI. Không gọi AI trong hover/tap.
- Cloze answer đang bị ẩn thì không mở popup dictionary; giữ UX và tránh làm lộ đáp án.
- Phát âm ưu tiên audio file hợp lệ, sau đó browser TTS; sentence audio được sinh phía server bằng Piper và phục vụ qua URL ký ngắn hạn.

### 3. Đánh giá thiết kế đang áp dụng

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

#### Điểm cần xác minh trước khi public production

1. **Archive chưa được áp dụng nhất quán:** route `PATCH /api/skills/reading/[id]/archive` đặt `archived`, nhưng public list hiện chỉ lọc `publishedRevisionId` và public detail chỉ kiểm tra revision. Cả hai không lọc `archived`; do đó trạng thái archive hiện chưa đảm bảo ẩn bài với học viên. Admin list cũng không trả field này trong DTO hiện thấy.
2. **Xóa chưa phải một thao tác nguyên tử:** DELETE hiện lần lượt xóa batch items, batches, revisions rồi material; lỗi giữa chừng có thể để dữ liệu dở dang. Không thấy cleanup manifest/audio R2 hoặc tri thức ApprovedVocabulary theo material (tri thức exact-context có thể được chia sẻ giữa nhiều bài, nên không nên xóa bừa).
3. **Một số trạng thái có thể lệch nhau khi lỗi:** attach cập nhật draft trước rồi mới ghi `attachedPositions` vào item; metadata audit thất bại được log nhưng không hoàn tác annotation. Đây là hợp lý nếu audit chỉ là phụ trợ, nhưng UI/metric không được xem metadata ấy là nguồn chân lý.
4. **Kiểm thử:** repository có bộ test `tests/reading`; kiểm thử unit không thay cho test MongoDB thật, WiktAPI/AI integration, R2, cạnh tranh hai admin, hoặc publish/archive end-to-end.

### 4. Định hướng lưu trữ production

#### 4.1 MongoDB: giữ dữ liệu có cấu trúc, lập chính sách dung lượng và phục hồi

- Dùng MongoDB managed có replica set, backup tự động/PITR, mã hóa at-rest, phân quyền tài khoản theo least privilege, secret rotation và kiểm tra restore định kỳ. Chọn nhà cung cấp/region theo latency, residency, chi phí và khả năng vận hành thực tế.
- Bảo toàn các ranh giới hiện có: `ReadingMaterial` cho draft, `ReadingRevision` cho snapshot, `ApprovedVocabulary` cho tri thức dùng lại, batch/item cho workflow. Không đưa audio bytes vào MongoDB.
- Đo BSON size của material/revision, số chương, annotation/chương và tốc độ tăng revision. Cảnh báo trước ngưỡng vận hành an toàn, không chờ tới giới hạn 16 MiB.
- Nếu một bài dài hoặc có nhiều annotation tiến gần giới hạn document, tách chapter/revision thành document riêng theo `materialId + revisionId + chapterId`, đồng thời giữ manifest/con trỏ revision để publish vẫn nhất quán. Chỉ làm sau khi có số liệu và migration/rollback plan; hiện mô hình document đơn giản có lợi hơn.
- Thiết lập retention có chủ đích cho batch đã hoàn tất/thất bại và revision cũ: giữ đủ cho audit/rollback, sau thời hạn có thể archive/xóa theo policy. Không TTL revision đang được trỏ tới, batch chưa kết thúc, hoặc tri thức còn được tham chiếu.
- Xem việc thêm lịch sử phiên bản/reviewer vào `ApprovedVocabulary` trước khi cùng context có thể bị nhiều người duyệt/sửa. Có thể lưu immutable approval versions riêng và để document hiện hành là pointer/cache; annotation published vẫn giữ definition snapshot.

#### 4.2 R2/object storage: asset, manifest, lifecycle

- Tiếp tục giữ audio và asset dạng binary trong object storage; Mongo chỉ giữ object key, hash, loại nội dung, kích thước, codec, thời điểm tạo, quyền/license và quan hệ revision/material cần thiết.
- Giữ bucket private; chỉ server được ghi manifest và cấp signed URL có thời hạn. Không lưu signed URL vào revision hay database vì URL hết hạn; chỉ lưu object key ổn định.
- Hoàn thiện quy trình asset: tạo object idempotent → kiểm tra metadata/hash → ghi manifest → phát URL. Có job đối soát để tìm object không có manifest, manifest trỏ object thiếu và manifest không còn tham chiếu; cleanup theo grace period, không xóa ngay sau publish/delete.
- Định nghĩa lifecycle theo loại asset, thời hạn giữ bản gốc/biến thể và chính sách backup/replication. Dùng CDN/cache công khai chỉ với asset có quyền truy cập công khai rõ ràng; URL học viên cần giới hạn quyền/thời gian.
- Cân nhắc lưu WAV đã chuẩn hóa/codec tối ưu theo client nếu bandwidth hoặc chi phí tăng; đo chất lượng, kích thước và hỗ trợ trình duyệt trước khi chuyển đổi.

#### 4.3 Queue và cache dùng chung

- Khi cần xử lý nền độc lập với tab, chuyển dispatch sang queue bền vững (ví dụ managed queue phù hợp hạ tầng) và worker riêng. Giữ Mongo item làm trạng thái workflow; message chỉ mang batch/item ID, version/hash, không mang nội dung nhạy cảm nếu không cần.
- Yêu cầu idempotency, lease/visibility timeout, retry có backoff, dead-letter, cancellation, quota/rate-limit toàn hệ thống và giới hạn chi phí/provider. Không tự chuyển sang provider trả phí khi quota miễn phí hết nếu chưa có chính sách được duyệt.
- Lưu metrics: queue age/depth, processing latency, retry/failure, WiktAPI error/latency, AI provider/model/usage, cost, cache hit, batch stale và orphan revision/asset. Log ID tương quan và mã lỗi; tránh log toàn văn bài đọc hoặc secrets.
- Nếu chạy nhiều instance, thay cache process-local bằng cache dùng chung (hoặc chấp nhận cache phân tán miss có đo lường). Cache key phải gồm language + normalized word; TTL và invalidation cần phù hợp với nguồn ngoài. Không cache lỗi upstream thành “không tìm thấy”.

### 5. Lộ trình ưu tiên

#### Trước khi mở rộng production

1. Sửa/định nghĩa archive: lọc bài archived ở public list/detail và audio authorization, hoặc bỏ endpoint nếu chưa muốn archive có nghĩa đó; bổ sung test.
2. Chốt chiến lược backup/restore MongoDB, private bucket, asset lifecycle và quy trình restore test.
3. Thêm test integration cho lưu draft/version conflict, attach approved-only, publish snapshot, archived access, batch resume/retry và R2 manifest/signing.
4. Bổ sung metric/alert về Mongo document size, provider errors/quota, batch age, orphan revisions/assets; đặt rate limit theo admin/user.

#### Khi tải hoặc độ tin cậy đòi hỏi

5. Tách batch processing thành worker + queue để không phụ thuộc tab trình duyệt; giữ xử lý idempotent và human approval.
6. Đặt ngưỡng đo lường để quyết định tách chapter/revision khỏi document; migrate có dual-read/verification/rollback.
7. Thêm approval history/provenance có reviewer, timestamps, nguồn/link/license, phiên bản nguồn và cơ chế revert.
8. Đánh giá CDN/cache, codec audio, phân vùng dữ liệu và retention dựa trên số liệu thực tế; không triển khai microservices chỉ vì dự đoán tải.

### 6. Tài liệu và source liên quan

Tài liệu Phase 2–3 mô tả các pilot trước đó; phần batch trong source hiện đã có persistence MongoDB và review/attach workflow nên khi có khác biệt, ưu tiên code hiện hành:

- [Audit Reading & Dictionary](./reading-dictionary.md#source-phase-00-audit-reading-dictionary-md)
- [Phase 2 — Reading Dictionary & Admin Vocabulary Review](./reading-dictionary.md#source-phase-2-reading-dictionary-admin-vocabulary-review-md)
- [Phase 3 — Automatic Reading Analysis Pipeline](./reading-dictionary.md#source-phase-3-automatic-reading-analysis-pipeline-md)
- [ReadingMaterial model](../src/models/ReadingMaterial.ts), [ReadingRevision model](../src/models/ReadingRevision.ts), [ReadingVocabularyBatch model](../src/models/ReadingVocabularyBatch.ts), [ApprovedVocabulary model](../src/models/ApprovedVocabulary.ts)
- [Reading schema](../src/models/reading/reading-content-schema.ts), [annotation schema](../src/models/reading/annotation-schema.ts)
- [Reading annotation API](../app/api/admin/skills/reading/%5Bid%5D/annotations/route.ts), [publish API](../app/api/admin/skills/reading/%5Bid%5D/publish/route.ts), [student detail API](../app/api/skills/reading/%5Bid%5D/route.ts)
- [Batch generation service](../lib/reading/generate-vocabulary-batch.ts), [batch processing service](../lib/reading/process-vocabulary-batch.ts), [batch review API](../app/api/admin/skills/reading/%5Bid%5D/vocabulary-batches/%5BbatchId%5D/route.ts)
- [WiktAPI service](../lib/dictionary/wiktapi.service.ts), [AI enrichment](../lib/ai/modules/reading-dictionary/suggest.ts), [approved knowledge store](../lib/ai/modules/reading-dictionary/knowledge.ts)
- [Sentence audio storage](../lib/reading/sentence-storage.ts), [R2 storage client](../lib/material-storage.ts)
- [Reading tests](../tests/reading/)

---

<a id="source-readme-v4-md"></a>

## Alice AI Core V4 — Automatic Reading Analysis Pilot

**Tài liệu nguồn:** `README-V4.md`


V4 extends V3; the unified provider/config/types are unchanged. Copy only the four production changes listed below if V3 is already installed. For a fresh install, use the V3 README plus this file.

### Changes
- `lib/reading/vocabulary-analysis.ts`: groups exact marked-context targets using the existing tokenizer output, retains wordIndex positions and case, caps each batch at 30.
- `components/admin/skills/reading/VocabularyPanel.tsx`: chapter analysis button, sequential requests, progress, stop, resume, filters, manual entry, individual approval, AI reanalysis.
- `lib/ai/modules/reading-dictionary/suggest.ts`: a single dictionary candidate goes to teacher review without LLM; zero or multiple candidates use unified provider. Single candidate is not guaranteed correct; POS can be source code, lemma defaults to surface word, admin must check. No generated IPA/audio.
- `app/api/admin/skills/reading/vocabulary/suggest/route.ts`: optional forceAI flag bypasses approved lookup and single-sense shortcut for explicit reanalysis. Existing admin auth and approval route preserved.

### Install/test
1. Create a branch and merge the four files. Keep the existing `reading-admin.tsx` V3 panel integration and project normalizer. No env changes relative to V3.
2. `bash tests/run.sh` and `bash tests/run-analysis.sh`; then `npx tsc --noEmit`, `npm run dev` in the actual project.
3. In Admin Reading > Từ vựng AI, choose a chapter, click Phân tích tự động / tiếp tục. Review each item before approval. Repeat for each chapter. If an error occurs, resume or select the failed item for manual input/skip. Reanalysis may replace an unsaved suggestion. Test English May/may, bank in different contexts, French accented text, 429, cancel, and reload.

### Deliberate limits
This is interactive batch processing, not a persistent worker or a trigger on upload. Unapproved results live only in mounted panel state and are lost on reload/change of chapter/text; approved results persist in MongoDB. Stop aborts the browser request but cannot guarantee an already-started provider call stops. One request per distinct marked context, sequential; batch limit is client-side, not a server quota or global rate limiter. No guaranteed zero billing; account Free Tier must be checked. Exact-context matching is not semantic matching. No phrase recognition, lemmatizer or Wiktionary fallback added. No automatic approval, no student-facing changes, no revision annotations. Full project normalizer, draft save API, student renderer and package configuration are still missing. Core tests use mocked network; analysis tests use synthetic tokenizer output, not the real normalizer. No live APIs/database or full Next.js build performed.

---

<a id="source-readme-v5-md"></a>

## Alice AI Core V5 — Phase 4: Reading Revision & Annotations

**Tài liệu nguồn:** `README-V5.md`


Start here. This archive extends V4; previous README files are historical. Phase 4 is a standalone integration patch, not a complete Next.js repository. See [full technical documentation](./reading-dictionary.md).

### What changed
- New server-owned `ReadingMaterial.draftVocabulary` sidecar. Explicit admin attachment after vocabulary approval; GET reloads saved bindings, POST attaches/removes/clears and increments the draft `__v`.
- Server resolves actual saved chapter occurrences through the existing normalizer and approved knowledge, not client-provided meaning. Stale text/language/context excluded on read and publish.
- Existing revision snapshot and public detail now include chapter annotations. Old revision stays unchanged until republish.
- Admin editor updates version after attach. New `AnnotatedDictionaryWord` adapter is ready for student renderer wiring, which remains a required integration step.
- Unified AI provider and previous V4 functionality unchanged. No new env or dependency.

### Install
1. Create `feature/reading-revision-annotations` on your actual Alice repository. Merge files listed in section 4 of the Phase 4 documentation. Do not overwrite unrelated recent code. Check paths: the ZIP original publish filename differed from the client URL; this package uses `/api/admin/skills/reading/[id]/publish`. `published-types.ts` path also needs confirmation.
2. **Before deployment, inspect `/api/admin/skills/reading` GET/PUT.** It must preserve the sidecar, prevent client writes to it, validate content, compare/increment the same `__v`, and return actual version. See section 7.1. The source for that route is not supplied; it is not replaced here.
3. Keep the project's normalizer; no mock tokenizer is installed as production code. Keep existing `.env.local`.
4. Run tests below, then `npx tsc --noEmit` and `npm run build` in the actual project. Test on a development DB.
5. Admin: save draft → analyze vocabulary → approve → attach → publish. Test public detail and verify version increments. On conflict reopen draft. On text/language change old annotations are excluded. Previous public revision stays until publishing.
6. Wire adapter into actual student token renderer; keep blanks hidden. Integration example and test checklist in full docs.

```bash
bash tests/run.sh
bash tests/run-analysis.sh
bash tests/run-annotations.sh
bash tests/run-annotation-routes.sh
```

39/39 offline tests passed (14 AI, 5 analysis, 10 annotation helpers, 10 mocked route tests). Full Next.js build, real MongoDB/Mongoose validation, real tokenizer, real student render and actual APIs not tested. The actual save route, tokenizer, student component, package.json and tsconfig.json remain missing. Pending suggestions still local state, and Phase 5 persistent jobs/quota are not implemented.
