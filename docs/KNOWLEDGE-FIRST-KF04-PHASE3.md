# KF-04 Phase 3 — Retrieval Quality Fix

## Kết luận

Đã triển khai sửa chất lượng truy hồi ở tầng keyword, relevance filtering và focus provenance. Live benchmark xác nhận B04/B05 tìm được gold rule ở vị trí đầu, Recall@8 giữ nguyên 100%, số rule non-gold giảm từ 56 xuống 3 trên 9 case có gold labels. Chưa thể xem đây là chứng minh grammatical applicability: Gold Standard có 10 case, chỉ 9 case có nhãn; Knowledge Base live chỉ có 8 Writing rules tiếng Anh.

Không thay đổi Detection, Verification, `assessWriting`, dữ liệu Knowledge Base, embedding hiện có, Atlas Vector Search index, feature gate mặc định hoặc retrieval budgets.

## Root cause đã xác minh

1. **Keyword miss do khác biệt morphology và candidate prefilter**
   - Keyword retrieval lập candidate set trong MongoDB trước khi application-side scoring chạy. `$match` cần `keywordTokens` giao với danh sách query tokens; do đó biến thể như `wants`/`want` hoặc `playing`/`play` có thể không đưa rule vào candidate set. DB-side ranking dùng token intersection và phrase intersection; application-side relevance có morphology expansion, phrase evidence và lexical evidence có trọng số khác.
   - B05 có rule tiếng Anh được giải thích chủ yếu bằng tiếng Việt. Exact lexical tokens của câu tiếng Anh không đủ để tìm rule; cần tín hiệu khái niệm dựa trên cấu trúc preposition + verb, không phải thêm từ/câu benchmark vào production.
   - Query terms trước đó có giới hạn và phân bố không bảo đảm giữ thông tin ở giữa/cuối văn bản.
   - Căn cứ source: `retrievalKeywordTerms`, `writingMorphologyForms`, `sampleEvenly`, `keywordPipeline` và `$set.keywordRelevance` trong [rule-search.ts](../lib/writing/rule-search.ts#L1086).

2. **Vector score bị coi như relevance**
   - Trước thay đổi, candidate vector có thể vượt relevance filter chủ yếu nhờ similarity cao, dẫn tới B08/B09 trả đủ 8 rules dù phần lớn ngoài Gold Standard.
   - Similarity không đủ để chứng minh ngữ cảnh lexical hoặc grammatical phù hợp.
   - Căn cứ: filter/fusion hiện tại trong [retrieveWritingKnowledgeContext](../lib/writing/rule-search.ts#L2199).

3. **Query provenance và document focus bị trộn**
   - `wqN` xác định vector query, không phải original chunk. Việc dùng query ID thay cho focus provenance có thể đánh dấu sai chunk hoặc không thể biết chunk nào được hỗ trợ.
   - Căn cứ mapping: `focusTerms`, `lexicalFocusIds` và `getSemanticFocusIds` trong [retrieveWritingKnowledgeContext](../lib/writing/rule-search.ts#L2176).

4. **Rủi ro nhiễu từ token trong ví dụ**
   - Token trong quoted example có thể tạo lexical support dù không xuất hiện như trigger trong mô tả rule. Trường hợp rule giới từ có ví dụ chứa `meet` nhưng văn bản chỉ nói `meet friends` minh họa nguy cơ này.
   - Không có dữ liệu đủ để kết luận toàn bộ Knowledge Base có duplicate nội dung. Không xóa hoặc gộp rule nào.

## Thay đổi theo Change ID

### KF04-P3-01 — Keyword Retrieval

- Tạo biến thể morphology lúc truy vấn tiếng Anh và tiếng Pháp; không sửa `keywordTokens`, `keywordPhrases` đã lưu và không cần migration/backfill cho thay đổi này.
- Lọc common tokens, chọn đều tối đa 32 token và 60 phrase trên toàn văn bản, giữ thông tin đầu/giữa/cuối; query expansion được giới hạn tối đa 60 dạng.
- Thêm cầu nối khái niệm giới từ có điều kiện giữa ngôn ngữ văn bản và rule. Dạng hiện tại chỉ chấp nhận frame có object viết hoa (hoặc frame infinitive tiếng Pháp), tránh nhầm cấu trúc danh từ thông thường như `about life in a small town`/`of fresh fruit`.
- Bổ sung regression bao gồm `wants`/`want`, sampling văn bản dài, common-token noise, French morphology và frame giới từ.
- Hàm liên quan: `writingMorphologyForms`, `sampleEvenly`, `writingPhrases`, `retrievalKeywordTerms`, `hasPrepositionVerbFrame`.
- Không ghi database. Không yêu cầu backfill theo implementation hiện tại.

### KF04-P3-02 — Context-aware Relevance Filtering

- Giữ nguyên weighted RRF; raw vector similarity không được cộng trực tiếp với keyword score.
- Giữ semantic retrieval khi thiếu exact lexical match, nhưng vector-only support cho chunk yêu cầu result hạng 1 trong query tập trung, đạt ngưỡng similarity hiện có và cách score tiếp theo ít nhất `0.02`. Ngưỡng similarity hiện có không bị nâng.
- Candidate lexical được xét theo distinct/core token, phrase, concept hoặc exact single-token example evidence. Một broad metadata result duy nhất còn được giữ trong trường hợp fallback tương thích hiện có.
- Vector similarity, lexical score, query rank và channel rank vẫn được lưu riêng trong provenance.

### KF04-P3-03 — Focus Coverage Mapping

- Tách `queryIds` (`wq1`, `wq2`...), `queryScores`, `queryRanks` khỏi `focusIds` (`chunk:cN`).
- Query document-level không tự phủ tất cả chunks. Lexical focus được tính riêng trên từng original chunk range; vector focus chỉ gán cho chunks gắn với query tập trung có bằng chứng rank/score.
- Offsets và source text không bị sửa. `coveredFocusIds` là dấu hiệu lexical/semantic retrieval, không khẳng định lỗi ngữ pháp.

### KF04-P3-04 — Redundancy

- Dedup tiếp tục theo `entryId` và phiên bản rule hợp lệ mới nhất; không dedup chỉ vì cùng `errorCode`.
- Không xóa, ghi, gộp hay cập nhật rule trong Knowledge Base. Rule có điều kiện khác nhau vẫn được giữ; regression test xác nhận hai điều kiện cùng `errorCode` không bị nhập nhầm.
- Weighted RRF không đổi. Dữ liệu 8 rule live không đủ để chứng nhận không tồn tại duplicate ngữ nghĩa trên toàn bộ kho.

## Files và hàm liên quan

| File | Hàm/khu vực | Thay đổi |
|---|---|---|
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1086) | `writingMorphologyForms`, `sampleEvenly`, `writingPhrases`, `retrievalKeywordTerms` | Retrieval-time morphology, sampling, phrase/token selection và giảm common-token noise. |
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1171) | `hasPrepositionVerbFrame`, `relevanceTerms`, `relevanceEvidence` | Cross-language concept evidence, quoted-example handling, lexical/phrase/concept evidence và focus matching. |
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1781) | `planWritingAdaptiveQueries` | Giữ query provenance riêng và chuyển original focus IDs qua query deduplication. |
| [lib/writing/rule-search.ts](../lib/writing/rule-search.ts#L1934) | `retrieveWritingKnowledgeContext` | Candidate merge, focus mapping, relevance filtering và weighted RRF; không thay đổi trọng số RRF. |
| [tests/writing-rule-search.test.ts](../tests/writing-rule-search.test.ts#L1758) | KF04-P3 tests | Bổ sung 12 test retrieval quality và regression. |
| [scripts/benchmark-writing-retrieval.ts](../scripts/benchmark-writing-retrieval.ts#L50) | benchmark result serialization | Bổ sung Precision@8, per-rule provenance và resource checks vào kết quả. Gold Standard và benchmark sentences không sửa. |

`rule-store.ts` và `preprocess.ts` được rà soát nhưng không cần sửa. Không sửa `assessWriting`, Detection hoặc Verification.

## Benchmark trước/sau

Controlled live run dùng cùng Gold Standard, Atlas/Gemini free-tier configuration và 8 approved English rules. Có 9 case có labels (16 gold identities); B10 không có gold label và không được tính. Mỗi run dùng 11 embedding requests tổng cộng; số request mỗi context không vượt 2. Không gọi assessment/LLM, không persist student text/embeddings, không ghi Knowledge Base.

| Metric | Trước | Sau | Ghi chú |
|---|---:|---:|---|
| Hits@1 | 5/16 | 9/16 | Hits được tính theo gold identities nằm trong top-k qua 9 case. |
| Hits@3 | 13/16 | 14/16 |  |
| Hits@8 | 16/16 | 16/16 | Recall@8 giữ 100%. |
| Macro Precision@8 | 0.222 | 0.928 | Trung bình precision theo case, chia cho số kết quả trả về (tối đa 8). |
| Tổng non-gold rules | 56 | 3 | Trên 9 case có labels. |
| Max latency | 1,117 ms | 1,073 ms | Không vượt deadline 8,000 ms. |
| Average latency | 690 ms | 702 ms | Tăng 12 ms; benchmark nhỏ, dao động mạng đáng kể. |
| Max payload | 4,303 chars | 2,383 chars | Không vượt 8,000 chars. |
| Max MongoDB queries/context | 4 | 4 | Không vượt 6. |
| Embedding requests tổng | 11 | 11 | Không vượt 4/context. |

| Case | Trước | Sau | Focus và candidate filtering sau |
|---|---|---|---|
| B04 | Gold không ở rank 1; 7 non-gold | Gold ở rank 1; 0 non-gold | `chunk:c1`; lọc 7 candidates. Rule `writing:en:auto-648201847cbad9eb3771e8173b2aade009d35b7a83f7ffb74eb599863c4f473f`, version 1, title “Định dạng động từ sau các động từ như want, hope, decide, plan”. |
| B05 | Gold ở vị trí 8; 7 non-gold | Gold ở rank 1; 0 non-gold | `chunk:c1`; lọc 7 candidates. Rule `writing:en:auto-927fefd0e66bc025af2d45f4dcac518c8f7085d63714e7c1b0fa502596bdb390`, version 1, title “Định dạng động từ sau giới từ”. |
| B07 | 4 non-gold; chỉ `chunk:c1`; lọc 0 | 0 non-gold; `chunk:c1`–`chunk:c4`; lọc 4 | Tất cả 4 gold rules được giữ. |
| B08 | 8 rules, 5 non-gold; focus `c1,c3`; lọc 0 | 5 rules, 2 non-gold; focus `c1,c2,c3,c4,c5,c7,c8`; lọc 3 | Chỉ 3/3 gold identities; còn 2 non-gold, không kết luận chúng sai ngữ pháp. |
| B09 | 8 rules, 5 non-gold; focus rỗng; lọc 0 | 4 rules, 1 non-gold; focus `c1,c2,c3,c6`; lọc 4 | 3/3 gold identities; giữ một candidate non-gold. |

Sau benchmark, query-level vector scores giữ riêng với lexicalScore; ví dụ B04 vector similarity `0.816`, lexicalScore `2`, source `keyword+metadata+vector`, rank vector 1. Đây là tín hiệu retrieval, không phải bằng chứng correction đúng.

## Tests và kiểm tra

- `npm run test:writing`: **129/129 PASS**, gồm toàn bộ 117 regression tests baseline và 12 test mới.
- `npx tsc --noEmit`: **PASS**.
- `git diff --check`: **PASS**.
- Live benchmark: Recall@8 100%, max latency 1,073 ms, max payload 2,383 chars, max Mongo queries/context 4, 11 embedding calls tổng.
- Không thay đổi RRF weights, budgets, DB/index, embeddings, feature gate mặc định hay assessment behavior.

## Hạn chế và rủi ro còn lại

1. Database candidate selection vẫn cần exact `keywordTokens` intersection trước khi tính `keywordPhrases`; do đó phrase-only match có thể không lọt vào candidate set. Application-side weighted morphology/phrase scoring và database-side token/phrase intersection ranking vẫn không đồng nhất. KF-04 cần xem xét union candidate selection theo token **hoặc** phrase, nhưng phải đo query plan/selectivity trước; nếu cần lưu metadata/index mới thì cần migration/backfill và approval riêng.
2. Morphology là heuristic, không phải lemmatizer/POS tagger. Inflection bất quy tắc và câu có cấu trúc phức tạp vẫn có thể miss hoặc nhiễu. Frame preposition hiện dựa một phần vào viết hoa/infinitive, nên không bao phủ mọi bare verb/object thông thường.
3. `coveredFocusIds` chứng minh có evidence retrieval tại range, không khẳng định rule áp dụng đúng hoặc có lỗi. B08 vẫn ghi nhận 7/8 chunks, cần đánh giá thêm bằng dữ liệu đa dạng trước khi dùng làm quyết định applicability.
4. Gold Standard sơ bộ, 8 English rules là inventory nhỏ; kết quả không đại diện cho French, nội dung ngoài benchmark, hay kho lớn.
5. Candidate lọc chặt hơn có thể làm giảm recall cho rule chỉ liên quan ngữ nghĩa nhưng không đứng đầu query focus; tiếp tục theo dõi semantic-only test và live benchmark trước khi điều chỉnh ngưỡng.

## Readiness cho KF-05

**Sẵn sàng cho KF-05 ở mức candidate, không phải grammatical applicability.** Các giới hạn hiện tại được giữ; B04/B05 đã cải thiện và B07–B09 giảm non-gold. KF-05 nên định nghĩa cách đánh giá relevance/applicability độc lập, kiểm tra phrase-only query candidate issue và mở rộng benchmark/Gold Standard trước khi thay đổi schema, chỉ mục hoặc threshold. Không nên diễn giải `coveredFocusIds` hoặc similarity score như một quyết định sửa lỗi.
