# PHASE 2 — Reading Dictionary & Admin Vocabulary Review

**Dự án:** Alice Teaching Land | **Baseline:** Reading Pilot V1, cập nhật provider V3 và logic đề xuất V4 | **Trạng thái:** source thử nghiệm đã viết; chưa kiểm thử tích hợp database, auth và browser trên repo đầy đủ.

## 1. Mục tiêu nghiệp vụ

Giáo viên chọn một từ trong bài Reading, xem ngữ cảnh được đánh dấu, truy xuất tri thức đã duyệt hoặc tra WiktAPI, yêu cầu AI chọn/bổ sung nghĩa khi cần. Giáo viên được sửa nghĩa, từ loại, lemma, phiên âm, accent, câu ví dụ, audio và nguồn trước khi xác nhận. Tri thức đã xác nhận lưu MongoDB và có thể tái sử dụng nếu khớp từ, ngôn ngữ và ngữ cảnh.

Đây là Human-in-the-loop. Kết quả được xác nhận không phải là trọng số mới của AI; hệ thống tích lũy dữ liệu và truy xuất lại. Chưa có fine-tuning hoặc vector search. Phase 2 chỉ xác nhận tri thức ở cấp kho dùng chung, chưa gắn nghĩa vào bản published của bài.

## 2. Source map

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

## 3. Contracts dữ liệu thực tế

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

## 4. Kho tri thức ApprovedVocabulary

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

## 5. WiktAPI service

`lookupDictionary(word,language)` truy vấn full và definitions song song. 12s timeout, revalidate 86400. Lọc định nghĩa đúng lang_code và có POS/glosses. Sử dụng `senseKey` trên toàn bộ glosses để đối chiếu full entries và definitions; chỉ lấy pronunciations khi có duy nhất một match ở cả hai tập. Chỉ lấy audio URL HTTPS từ mp3_url/ogg_url; tạo audioSourceUrl Commons nếu có sound.audio. Kết quả trả `{entries,sourceUrl}`; sourceUrl trỏ Wiktionary tiếng Việt theo word.

Không có truy vấn MediaWiki trực tiếp. Đường dẫn Wiktionary chỉ là nguồn tham khảo, không phải bằng chứng dữ liệu đã được lấy trực tiếp từ trang. Các trường glosses được đặt tên meaningVi trong code nhưng cần kiểm tra ngôn ngữ/nội dung thực tế. AudioSourceUrl từ service hiện chưa được giữ trong VocabularyDefinition của pilot.

## 6. Luồng đề xuất ở V4 (kế thừa Phase 2)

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

### 6.1 Prompt và validation

Ứng viên lấy từ `entries.flatMap(entry.senses)` có nghĩa, POS, ví dụ, pronunciations; tối đa 30. Prompt yêu cầu AI đóng vai biên tập từ điển Anh/Pháp, xem input là dữ liệu, chọn target được đánh dấu, trả JSON gồm `lemma`, `meaningVi`, `partOfSpeechVi`, `example`, `candidateIndex` (zero-based hoặc null). Không tự tạo IPA/audio/URL; nghĩa và POS bằng tiếng Việt; giáo viên duyệt.

Validator kiểm tra object, string khác rỗng, lemma/POS tối đa 100, nghĩa/example tối đa 1000, candidateIndex null hoặc integer hợp lệ. Nếu candidate được chọn, chỉ gắn IPA/accent/audio khi có duy nhất một pronunciation; sourceUrl từ dictionary. Không có pronunciation thì để rỗng. `aiProvider` và `aiModel` từ AIResult.

V1/V3 thường gọi LLM sau lookup. V4 thêm shortcut một ứng viên, chuyển chờ duyệt không gọi AI; lemma mặc định word, POS có thể là mã nguồn từ điển chưa dịch. Trường hợp nhiều ứng viên vẫn cần đối chiếu ngữ nghĩa; candidateIndex hợp lệ không chứng minh meaningVi do AI viết đúng với candidate.

### 6.2 API suggest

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

### 6.3 API approve

`POST /api/admin/skills/reading/vocabulary/approve`

```json
{"word":"May","language":"en","context":"I may visit Paris in [[May]].","lemma":"May","definition":{"meaningVi":"Tháng Năm","partOfSpeechVi":"Danh từ riêng","ipa":"/meɪ/","accent":"","audioUrl":"","example":"My birthday is in May.","sourceUrl":""}}
```

Auth giống suggest. Word/lemma/POS/meaning/context required; giới hạn độ dài; IPA/accent tối đa 200; example 1000; URL rỗng hoặc bắt đầu https:// và <=2000. Context hiện chỉ kiểm `includes(word)`, yếu hơn marker check ở suggest. Server lấy language từ body, không tin language nested. 200 `{ok:true}`, 400 dữ liệu lỗi, 500 không lưu được. Không tự gọi AI ở approve.

Điểm cần sửa trước production: validate URL bằng URL parser/allowlist khi phù hợp; kiểm tra marker và occurrence server-side; xác minh draft/version; ghi reviewer/provenance; rate limit; chuẩn hóa input; không dùng client payload làm chứng cứ annotation. HTTPS không đảm bảo audio đúng từ, an toàn hay có quyền sử dụng.

### 6.4 Public dictionary

`GET /api/skills/reading/dictionary?word=May&lang=en`. Validate tương tự, NFC + trim; 200 lookup result kể cả entries rỗng, 400 invalid, 502 upstream lỗi. Không đọc approved store hoặc gọi LLM. Đây là fallback live lookup cần giữ cho bài cũ; không giả định học viên đã nhận dữ liệu được duyệt từ MongoDB.

## 7. Giao diện Admin

`EditorTab` mở rộng từ content/blanks/preview sang vocabulary. `VocabularyPanel` nhận text chương và language. V4 mount key `JSON.stringify([chapter.id,chapter.text,form.language])`: đổi chương/text/language làm remount. Khi chọn từ, hiển thị context, đề xuất, nguồn, các input chỉnh sửa, audio nếu https. Nút xác nhận chỉ bật nếu nghĩa và POS không rỗng, chưa ở source approved. Khi sửa một item đã duyệt, UI chuyển source dictionary (chưa duyệt), cần approve lại. Lưu thành công cập nhật local source approved và thông báo chưa gắn revision.

V4 có thêm filter, manual input, skip, reanalysis và batch (xem Phase 3). Manual input có source dictionary trong type hiện hành, vì chưa có source manual riêng; đây là giới hạn provenance cần sửa nếu mở rộng audit.

## 8. Quality assurance và bảo mật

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

## 9. Giới hạn và bàn giao

Phase 2 không có dedicated test suite integration riêng; 14 core tests chỉ kiểm hạ tầng, 5 analysis tests chỉ kiểm target/batch. Không được lấy tổng 19 PASS để tuyên bố MongoDB/approval/hover đã test thật. Các file auth/DB, normalizer và repo đầy đủ còn thiếu.

Tiếp theo Phase 3: phân tích theo lượt từ toàn chương. Phase 4: approve phải liên kết `materialId + chapterId + wordIndex + surfaceText + contextKey + draftVersion`; server đọc draft và tính lại context, chỉ lấy definition đã duyệt, snapshot vào revision, tăng version khi annotation đổi. Những field đó là proposal, chưa có trong API hiện tại. Không publish pending items và không lấy kho mutable mỗi hover của phiên bản cũ.
