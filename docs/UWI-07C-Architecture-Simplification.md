# UWI-07C — Global Integrity & Architecture Simplification

**Loại công việc:** Architecture audit và triển khai `UWI-07C-01`
**Ngày audit:** 2026-12-07
**Phạm vi:** Writing AI từ detection đến feedback projection và hiển thị học viên
**Kết quả:** Audit kiến trúc hoàn tất; `UWI-07C-01` đã triển khai và kiểm thử bằng mock. Các Change ID tiếp theo chưa thực hiện.

## 1. Tóm tắt

Pipeline đã có các mảnh kiến trúc đích — `UnifiedDecision`, `CandidateRegistry`, `correction-resolver` và `final-consistency` — nhưng chúng chưa phải các chủ sở hữu duy nhất:

1. `verification-contract.ts` hỗ trợ đồng thời legacy `VerificationRecordV2`, native `UnifiedDecision`, grounding, chuyển đổi legacy sang native và recovery/precedence.
2. `CandidateRegistry` lưu candidate native nhưng cũng mang state/projection riêng cho legacy. Luồng legacy vẫn tạo kết quả qua `applyVerificationResponse`; luồng native đi qua `correction-resolver`.
3. Normalize/validate/scope-check/atomic simulation được gọi lại ở nhiều boundary. Một số lần là defense-in-depth hợp lý; một số đang lặp vì cùng logic được chia giữa lifecycle, legacy verifier, recovery và final pass.
4. `final-feedback-builder` là orchestrator/projection, còn `final-consistency` là output guard; hai vai trò có thể được giữ riêng nhưng cần chốt rõ final guard là nơi duy nhất được phép xác nhận integrity của batch sau projection.
5. Secondary Detection Recovery (`recovery-stage.ts`) không phải cùng cơ chế với native/legacy decision recovery (`recoverNativeDecisions`). Hai cơ chế hiện cùng được gọi là recovery nhưng thực hiện việc khác nhau.

**Đề xuất:** giữ Hybrid RAG, detection/verification calls, grounding, semantic/scope safety, dependency/conflict resolution, atomic edit primitive và student visibility gates. Chuẩn hóa nội bộ theo thứ tự: Unified Decision Contract → một Candidate Registry → một Resolver → một Final Integrity Guard. Không gộp các guard chỉ vì chúng cùng kiểm tra anchor hoặc edit; trước hết phải phân biệt boundary và invariant.

## 2. Phạm vi và phương pháp

- Đọc 34 file TypeScript trong `lib/writing/`, các boundary liên quan trong `WritingWorkspace.tsx`, `editor-highlight.ts` và schema `WritingAttempt`.
- Đếm LOC bằng `wc -l`; LOC là số dòng vật lý, bao gồm dòng trống và comment.
- Đếm dependency tĩnh nội bộ bằng các import/re-export tương đối trong `lib/writing/`: **92 cạnh**, không tính package ngoài, alias `@/…`, dynamic import hay dependency chỉ có lúc chạy.
- Kiểm tra pipeline điều phối, các contract, nơi gọi Scope Guard/atomic edit, resolver, final consistency, và hai bề mặt hiển thị cho học viên.
- Đây là audit theo source hiện tại, không phải kiểm chứng live AI/provider. Không chạy typecheck/test trong phạm vi audit-only.

Worktree đã có thay đổi từ UWI-07B/UWI07B-FIX trước khi audit bắt đầu. Audit không sửa hay hoàn nguyên các thay đổi đó. File UWI-07B và `pipeline-audit.ts` là thành phần của công việc trước, không phải thay đổi của UWI-07C.

## 3. Số liệu module và dependency

### 3.1 Quy mô

| Phạm vi | Số module | LOC |
|---|---:|---:|
| Toàn bộ `lib/writing/**/*.ts` | 34 | 8,554 |
| Tập pipeline/decision/final-integrity cốt lõi bên dưới | 15 | 4,727 |
| Riêng `rule-search.ts` (Hybrid RAG retrieval) | 1 | 2,545 |

`rule-search.ts` chiếm khoảng 29.8% LOC của `lib/writing/`. Đây là thành phần RAG lớn nhưng không phải mục tiêu gộp vào pipeline decision; giữ nguyên ngoài phạm vi simplification này.

| Module cốt lõi | LOC | Import nội bộ trực tiếp | Trách nhiệm hiện tại |
|---|---:|---:|---|
| `assess.ts` | 484 | 14 | Điều phối detection, candidate lifecycle, verification, native/legacy commit, recovery và final builder |
| `detection-contract.ts` | 156 | 5 nơi dùng | Parse/chuẩn hóa detection response, instructions và limit |
| `feedback-processing.ts` | 537 | 4 | Normalize, anchor resolve, domain validation, narrow/consolidate, tạo hypotheses |
| `verify-feedback.ts` | 1,212 | 5 nơi dùng; 6 import nội bộ | Legacy verification, evidence/reference decisions, Scope Guard, revision revalidation, prompt và projection |
| `contracts/verification-contract.ts` | 380 | 5 nơi dùng; 3 import nội bộ | Legacy/native contracts, parse, grounding, projection và native recovery |
| `pipeline/detection-stage.ts` | 129 | 4 | Một detection provider call và knowledge retrieval |
| `pipeline/candidate-lifecycle.ts` | 397 | 2 nơi dùng; 8 import nội bộ | Normalize/validate/consolidate, retrieval và tạo candidate |
| `pipeline/verification-stage.ts` | 264 | 2 nơi dùng; 6 import nội bộ | Một verification provider call, payload/reference dictionary, native/legacy response |
| `pipeline/candidate-registry.ts` | 254 | 6 nơi dùng; 2 import nội bộ | Candidate/hypothesis state, legacy outcome bridge, competing replacement và projection |
| `pipeline/correction-resolver.ts` | 186 | 2 nơi dùng; 4 import nội bộ | Native choice/coalesce, dependency/conflict, atomic planning, commit và feedback projection |
| `pipeline/recovery-stage.ts` | 168 | 1 nơi dùng; 5 import nội bộ | Secondary detection findings, validate/scope/simulate và recovery groups |
| `correction/atomic-edit.ts` | 43 | 4 nơi dùng | Exact anchor, batch atomic simulation, revision decomposition |
| `correction/final-consistency.ts` | 259 | 1 nơi dùng; 3 import nội bộ | Final exact-anchor/replacement/overlap/simulation, taxonomy, recovery-group integrity và status normalization |
| `pipeline/final-feedback-builder.ts` | 238 | 1 nơi dùng; 7 import nội bộ | Kết hợp projection, final guard, feedback cap và diagnostic/log preparation |
| `pipeline/pipeline-audit.ts` | 20 | 1 nơi dùng | Chỉ tổng hợp counters; không ghi student text |

Các file còn lại trong inventory:

| Module | LOC | Module | LOC |
|---|---:|---|---:|
| `content.ts` | 10 | `error-taxonomy.ts` | 16 |
| `client-api.ts` | 17 | `ingestion.ts` | 36 |
| `request-body.ts` | 37 | `embedding.ts` | 41 |
| `import-jobs.ts` | 57 | `draft-store.ts` | 60 |
| `pipeline/assessment-context.ts` | 61 | `explain-issue.ts` | 64 |
| `preprocess.ts` | 70 | `read-docx.ts` | 76 |
| `parse-training.ts` | 85 | `rule-store.ts` | 107 |
| `pipeline/knowledge-context.ts` | 112 | `editor-highlight.ts` | 122 |
| `contracts/reference-dictionary.ts` | 156 | `types.ts` | 155 |
| `rule-search.ts` | 2,545 | — | — |

*Bảng module còn lại được nhóm để rút gọn. Tổng 34 module/8,554 LOC tính mỗi file đúng một lần.*

### 3.2 Độ tập trung và coupling

- `assess.ts` là hub điều phối có số dependency nội bộ trực tiếp cao nhất (**14**). Đây là orchestration phức tạp, không nhất thiết là logic cần đưa sang một module khác.
- `types.ts` được **20/34 module** import trực tiếp; thay đổi các kiểu feedback/anchor có blast radius lớn.
- `error-taxonomy.ts` được 6 module sử dụng; `assessment-context.ts` 6; `candidate-registry.ts` 6; `verification-contract.ts` 5; `verify-feedback.ts` 5; `atomic-edit.ts` 4.
- Đồ thị import có **một SCC hai module**: `candidate-registry.ts` ↔ `verification-contract.ts`. Hai chiều hiện là dependency type-only; đây là coupling khái niệm, không phải bằng chứng về vòng lặp runtime. `feedback-processing.ts` còn import runtime `effectiveEditKey` từ registry, khiến domain normalization phụ thuộc implementation/state của registry.
- `candidate-lifecycle.ts` gọi `validateCorrectionScope` từ `verify-feedback.ts`; do đó lifecycle phụ thuộc module legacy verifier 1,212 LOC chỉ để dùng một policy/check. `recovery-stage.ts` cũng dùng cùng entry point.

## 4. Kiến trúc hiện tại: Detection → Student Feedback

1. **Context:** `createAssessmentContext` phân đoạn bài viết, sentence/chunk ranges và tạo context dùng chung. Word-limit feedback được tạo trước detection.
2. **Detection:** `runDetectionStage` thực hiện một provider call; có thể lấy Hybrid RAG knowledge. `readDetectionResponse` kiểm tra cấu trúc response. Coverage được đối chiếu với sentence IDs trong `assessWriting`.
3. **Candidate lifecycle:** `runCandidateLifecycle` normalize, resolve anchor, validate theo context/prompt, consolidate/narrow và thực hiện retrieval bổ sung/hypothesis retrieval. Candidate sau đó được đăng ký bằng `registerLegacyCandidates`.
4. **Verification:** nếu có candidate (hoặc secondary recovery cần chạy), `runVerificationStage` thực hiện một verification provider call. Khi `WRITING_UNIFIED_RESOLVER_ENABLED=true`, payload thêm `unifiedCandidates`; response có thể chứa native decisions lẫn legacy `verifications`. Dictionary/RAG references được chuẩn hóa và nén trong payload.
5. **Hai nhánh quyết định:**
   - Legacy: `applyVerificationResponse` tạo kết quả verification/feedback; `commitLegacyOutcomes` ghi chúng vào registry bridge và `readLegacyOutcomes` dựng projection.
   - Native: `prepareNativeDecisions`/`recoverNativeDecisions` parse, ground và quyết định precedence; `planUnifiedResolutions` + `commitUnifiedResolutions` chọn/coalesce/conflict-check; `projectUnifiedFeedback` dựng feedback.
   - Trong nhánh native, legacy result vẫn được tính trong cùng response và có thể là nguồn recovery. Đây không phải thêm LLM call nhưng là hai representation, hai luồng kết quả và hai cơ chế commit.
6. **Secondary recovery:** `runRecoveryStage` xử lý kết quả bổ sung sau verification. Đây là recovery từ secondary detection, sinh candidate mới, group, normalize/validate/scope-check/atomic simulate. Nó khác hẳn `recoverNativeDecisions`, vốn khôi phục/đối chiếu native và legacy decisions.
7. **Final projection:** `buildFinalFeedback` ghép candidate đã consolidate, kết quả đã resolve và recovered items; `runFinalConsistency` kiểm tra batch sau khi ghép; sau đó áp dụng cap giữ nguyên recovery groups.
8. **Student boundary:** `WritingWorkspace` chỉ hiển thị language-error có `verificationStatus === "verified"`; `editor-highlight.ts` cũng chỉ tạo highlight cho verified item và exact anchor. Internal status không được đưa thành thông báo cho học viên. Schema lưu các status nội bộ trong feedback; không cần đổi schema để thực hiện simplification.

Luồng chính có tối đa một detection call và một verification call theo code hiện tại; secondary detection là dữ liệu trả về qua verification stage trong config đó, không được đề xuất thành provider call mới.

## 5. Đánh giá theo nhóm kiến trúc

### 5.1 Native/Legacy Verification và Unified Decision Contract

**Nên giữ**

- `UnifiedDecision` làm representation nội bộ duy nhất cho verdict/revision/evidence/semantic review.
- Parse nghiêm ngặt, exact quote/offset grounding, provenance của evidence/reference và kiểm tra semantic/scope tại boundary quyết định.
- Một provider verification request hiện tại; legacy output chỉ là compatibility input trong giai đoạn chuyển tiếp.

**Nên hợp nhất**

- Legacy record parsing → adapter tạo decision nội bộ → grounding/registry → resolver. Adapter chỉ tồn tại tại biên response, không chạy một resolver riêng.
- Tách rõ “parse”, “ground”, “precedence/recovery” trong contract; tránh để file contract vừa chứa hai external schemas vừa là nơi thực hiện policy recovery.
- Làm dependency một chiều cho provenance types để bỏ type-cycle Registry ↔ Contract. Giữ định nghĩa unified decision ở contract; registry chỉ giữ provenance trung tính, không cần phụ thuộc ngược vào kiểu response contract.

**Không nên loại bỏ**

- Legacy adapter trước khi bảo đảm tất cả provider/fixtures/cấu hình cũ đã được migrate.
- Evidence grounding hoặc semantic review. Complete sentence, dấu câu, lexical overlap hay một verdict `accept` đơn lẻ không đủ làm bằng chứng an toàn.

### 5.2 Candidate Lifecycle và Unified Candidate Registry

**Trùng/không rõ boundary**

- `feedback-processing.ts` đã normalize, validate, narrow, consolidate và tạo hypotheses; `candidate-lifecycle.ts` lại điều phối các bước đó, retrieval và scope validation.
- `CandidateRegistry` đồng thời là registry state, legacy outcome store/projection, competing replacement planner và hypothesis context projector.
- Feedback ban đầu đi qua lifecycle nhưng chưa phải mọi nguồn correction đều có cùng registry lifecycle; secondary recovery tạo thêm findings qua đường riêng.

**Đề xuất**

- Giữ một registry sở hữu identity, original anchor, hypotheses, provenance và resolution state cho cả detection candidates lẫn secondary recovery candidates.
- Registry không sở hữu parsing provider response, RAG search hay giao diện feedback. Candidate từ mỗi nguồn được thêm vào registry qua cùng invariant về identity/anchor, trước khi resolver quyết định.
- Phân biệt rõ ingress normalization với validation: parser xác nhận shape; normalizer chuẩn hóa anchor/enums; validator áp domain/context constraints. Chỉ bỏ lượt gọi lặp sau khi chứng minh hai boundary đang xác nhận cùng invariant.
- Chuyển `effectiveEditKey`/các kiểu provenance thành dependency một chiều, tránh normalization phải import runtime registry implementation.

### 5.3 Unified Resolver và Recovery

**Nên giữ resolver làm nơi ra quyết định duy nhất**

- Resolution cho native và legacy-adapted decisions cùng đi qua một resolver.
- Resolver sở hữu dependency/coalesce, replacement conflict, selection precedence, provenance commit và projection source-of-truth.
- Legacy outcomes chỉ còn là adapter input trong migration; không còn `commitLegacyOutcomes`/`readLegacyOutcomes` như một state machine song song sau khi parity đã được chứng minh.

**Cần phân loại trước khi đổi**

- `recoverNativeDecisions`: tương thích native/legacy decision và precedence.
- `recovery-stage.ts`: secondary detection, tạo candidate mới và group phụ thuộc.
- Shared revision coalescing trong resolver: nhiều candidate có thể cần cùng edit tổng hợp; provenance từng member phải được giữ để không mất correction phụ thuộc.

Không gộp hai loại recovery thành một thuật toán chỉ vì tên giống nhau. Secondary candidates cần được register trước khi resolver chốt output; nếu đổi thứ tự orchestrator, phải bảo toàn điều kiện chạy, giới hạn feedback và group integrity.

### 5.4 Normalization, Validation, Consolidation

- Detection parser, `normalizeFeedback`, `validateNormalizedFeedback` và consolidation giải quyết các cấp khác nhau: response shape → canonical representation/anchor → prompt/context constraints → duplicate/competing edits. Chúng không thể xóa đồng loạt.
- `narrow()` sửa phạm vi edit trước decision; đó là transformation có thể ảnh hưởng meaning/provenance, không chỉ là dedup. Không được bỏ hoặc chuyển qua final pass nếu chưa chứng minh anchor/replacement mapping.
- Recovered feedback tự chạy normalization/validation/scope checks. Có thể dùng chung helper ở ingress, nhưng vẫn cần chạy đối với nguồn input khác nhau (detection vs recovery).

### 5.5 Scope Guard, Atomic Validation và Final Consistency

**Các invariant thiết yếu**

- Exact anchor phải khớp nguyên văn với source trước khi sửa.
- Scope/semantic validation không được cho phép thay đổi subject, polarity, action hoặc ý nghĩa gốc chỉ vì replacement là câu hoàn chỉnh.
- Resolver phải giữ các dependent edits theo nhóm và từ chối các conflict thật; không commit một phần group.
- Batch edit sau projection phải có thể áp dụng đồng thời lên source; final guard giữ vai trò fail-closed cuối cùng.

**Vùng lặp đáng kiểm tra**

- `validateCorrectionScope` được gọi từ legacy verification/revision revalidation, candidate lifecycle, fallback, recovery và native resolver callback.
- Exact-anchor validation xảy ra tại normalization/grounding, Scope Guard, atomic edit và final consistency. Một số là kiểm tra ingress, một số là precondition khi resolve, và một số là final defense; không phải mọi lần đều thừa.
- `simulateAtomicEdits` được gọi trong resolver/recovery và final consistency. Resolver cần bảo đảm tính atomic của resolution/group; final consistency cần bảo vệ batch thực tế sau merge/projection. Đây là hai boundary khác nhau, nhưng final consistency không nên tái triển khai policy selection/conflict của resolver.
- Final consistency cũng kiểm tra recovery group completeness, taxonomy và status projection; các trách nhiệm này không thuộc exact-edit primitive.

**Đích simplification:** giữ `atomic-edit.ts` làm primitive thuần; resolver làm decision/group/conflict policy; gom các kiểm tra sau merge vào đúng một `runFinalConsistency`. Không xóa pre-resolver semantic guard. Chỉ giảm lượt anchor/simulation lặp khi có test chứng minh invariant tương đương tại boundary cuối.

### 5.6 Final Feedback Projection và Student UX

- `projectLegacyDecisions`, `applyVerificationResponse`, `projectLegacyOutcomes`, `projectUnifiedFeedback` và `buildFinalFeedback` tạo nhiều hình dạng feedback ở các giai đoạn khác nhau. Mục tiêu là một projection nội bộ duy nhất sau resolver; final builder chỉ orchestration/cap/diagnostics.
- Giữ verified-only display và verified-only editor highlighting. Chúng chặn các output ở hai bề mặt khác nhau; việc status không hiển thị không phải lỗi cần “khôi phục” bằng cách cho hiện unverified feedback.
- Giữ final cap và logic không cắt đôi recovery group.
- Schema `WritingAttempt` giữ validation feedback IDs, revision IDs và anchors; UWI-07C không cần thay schema.

## 6. Phân loại thành phần

| Hành động | Thành phần | Lý do/điều kiện |
|---|---|---|
| **Giữ** | Hybrid RAG: `rule-search`, `knowledge-context`, `reference-dictionary` | Retrieval, reference identity và language-aware evidence; không phải duplicate resolver |
| **Giữ** | `atomic-edit.ts` | Shared primitive nhỏ, thuần và dùng ở nhiều boundary |
| **Giữ** | Evidence grounding, Scope Guard, resolver dependency/conflict checks, final fail-closed guard | Các invariant khác nhau; cần giữ dù có thể chuẩn hóa cách gọi |
| **Giữ** | EN/FR prompts/taxonomy, free-tier/LLM-call policy, verified-only UI filters | Chính sách hiện hành và yêu cầu sản phẩm |
| **Hợp nhất** | Legacy/native result handling trong `verification-contract.ts`, `verify-feedback.ts`, `assess.ts` | Duy trì adapter ở provider edge, đưa cả hai về một Unified Decision nội bộ |
| **Hợp nhất** | Legacy state/projection và native registry/resolver | Một registry/resolver source-of-truth sau khi parity và migration gate đạt |
| **Hợp nhất** | Correction candidate từ detection và secondary recovery | Đăng ký cùng identity/provenance/dependency model trước khi resolve |
| **Đơn giản hóa** | `final-feedback-builder.ts` | Chỉ ghép projection, final guard, cap và diagnostics; không quyết định ngữ nghĩa candidate |
| **Đơn giản hóa** | Ingress normalize/validate call graph | Phân vai shape vs canonicalization vs domain validation, loại bỏ duplicate invocation có test chứng minh |
| **Chưa loại bỏ** | Legacy DTO/adapter, recovery compatibility, Scope Guard calls | Xóa quá sớm có thể làm mất provider compatibility, semantic safety hoặc dependent provenance |
| **Ngoài phạm vi** | `rule-search.ts` internals, database/schema/embedding/free-tier | Không phải mục tiêu audit simplification; phải giữ nguyên theo yêu cầu |

## 7. Rủi ro khi gộp/loại bỏ

| Rủi ro | Tác động có thể xảy ra | Điều kiện an toàn trước khi migrate |
|---|---|---|
| Legacy-to-native projection bị đổi | Native decision hợp lệ bị ghi đè, hoặc legacy fallback quá rộng | Test precedence: native complete/grounded thắng; fallback chỉ cho native thiếu/invalid |
| Registry trở thành state source duy nhất | Mất provenance/member identity khi shared revisions coalesce | Lưu member IDs, original anchors, revision/evidence source và resolution reason xuyên suốt |
| Recovery candidate đổi thứ tự đăng ký | Dependent correction bị bỏ một phần hoặc resolver không thấy candidate cạnh tranh | Batch/group tests qua recovery → registry → resolver → final guard |
| Scope Guard bị thu gọn sai | Replacement đổi subject, phủ định, hành động hoặc nghĩa | Giữ semantic evidence và negative tests; không dùng overlap/fluency/punctuation làm proxy |
| Final guard bị bỏ vì resolver đã validate | Projection/merge/cap có thể tạo batch khác với plan đã kiểm tra | Final guard tiếp tục kiểm tra output thật sau mọi merge |
| Parser/validator bị gộp thành một hàm | Input sai shape đi sâu hơn hoặc canonicalization bị bỏ | Contract tests cho invalid shape, malformed anchor, wrong language/prompt scope |
| Verification prompt/DTO đổi | Provider trả output tương thích một phần, feedback biến mất | Contract fixtures EN/FR, legacy/native/provider response tests trước rollout |
| Unified projection thay nhiều projection | Prompt/style feedback hoặc references bị rơi | Snapshot parity theo kind, IDs, explanations, references, statuses và ordering |
| Recovery groups gặp feedback cap | Candidate nhóm bị cắt rời hoặc cả group bị suppressed | Giữ group completeness invariant và test boundary quanh maximum |

## 8. Lộ trình migration theo Change ID

### `UWI-07C-01` — Chốt Unified Decision Contract

- Ghi rõ một internal decision shape và semantics của `accept`, `revise`, `reject`, `uncertain`, evidence, semantic review, references và provenance.
- Đưa legacy response qua adapter tại verification boundary; không tăng số provider/LLM call.
- Làm import dependency một chiều, loại type-cycle Registry ↔ Contract.
- **Gate:** typecheck; unit contract/grounding tests; native-vs-legacy precedence tests; EN/FR fixture parity; giữ nguyên số call logical.

### `UWI-07C-02` — Một Candidate Registry

- Registry sở hữu mọi candidate từ detection và recovery với identity, source/provenance, original anchor, hypotheses và dependency membership.
- Chuyển recovery candidates qua cùng registration invariants; không đưa retrieval/prompt/provider logic vào registry.
- Loại legacy outcome state/projection chỉ sau khi adapter/registry parity chứng minh đầy đủ output.
- **Gate:** uniqueness/anchor/provenance tests; coalesced dependent candidate tests; recovery group completeness; không mất candidate khi cap.

### `UWI-07C-03` — Một Unified Resolver

- Cho cả native decision và legacy-adapted decision đi qua cùng selection/coalesce/conflict/dependency resolver.
- Giữ nguyên atomic group decision và reject thật conflicts; resolver là nơi duy nhất chọn correction được commit.
- Gỡ `commitLegacyOutcomes`/legacy resolver path khi không còn consumer, không trước đó.
- **Gate:** end-to-end mocked pipeline tests cho dependency/conflict, complete native precedence, legacy fallback và correction output đồng thời có thể áp dụng.

### `UWI-07C-04` — Một Final Integrity Guard

- Chuẩn hóa final check trên output sau resolver, recovery merge và feedback projection.
- Chỉ `runFinalConsistency` xác nhận final batch, exact anchors, replacements, overlaps, combined simulation, recovery groups, taxonomy/status consistency.
- Giữ Scope Guard trước commit để semantic/scope safety; tránh để final guard tự suy luận ngữ nghĩa.
- **Gate:** negative semantic/scope tests, invalid anchors, overlap thật, combined edit failure, incomplete recovery group, status leakage và verified-only UI tests.

### `UWI-07C-05` — Gỡ compatibility residue

- Xóa adapter/legacy projection chỉ sau khi log counters và test fixtures chứng minh không còn caller/consumer.
- Rà soát diagnostics chỉ đếm/ghi metadata cần thiết; không log student text/provider payload.
- **Gate:** full writing suite, typecheck, `git diff --check`, API/UI projection parity và rollout rollback point.

`UWI-07C-01` được triển khai sau audit như mô tả ở mục 10. Các Change ID `UWI-07C-02` đến `UWI-07C-05` vẫn là kế hoạch, chưa thực thi.

## 9. Kết quả kiểm thử và giới hạn audit

- **Thay đổi source trong audit ban đầu:** không; triển khai sau đó chỉ thuộc `UWI-07C-01`.
- **Giới hạn dependency report:** 92 cạnh chỉ tính static relative imports/re-exports nội bộ; không phải call graph runtime và không bao gồm alias imports.
- **Giới hạn LOC của audit:** snapshot source trước `UWI-07C-01`, kể cả thay đổi chưa commit từ UWI-07B trước đó; 34 file `lib/writing/**/*.ts`. Không tính test, UI, API route hay schema vào tổng 8,554 LOC.
- **Live AI/provider validation:** audit ban đầu không thực hiện; kết quả thử live sau triển khai được ghi ở mục 10.6.

**Kết luận audit:** Có thể đơn giản hóa kiến trúc mà không bỏ các guard thiết yếu, nhưng phải migrate theo contract → registry → resolver → final guard. Không nên gộp mọi kiểm tra thành một “validator”: grounding, semantic scope, dependency resolution và final atomic integrity bảo vệ các boundary khác nhau.

## 10. UWI-07C-01 — Unified Decision Contract

### 10.1 Thay đổi contract

**Trước:** provider phải trả về phần lớn identity/canonical metadata (`sentenceId`, hypothesis/provenance và anchor/evidence offsets) cùng với decisions. Backend xử lý native và legacy response với các bước chuẩn hóa/grounding đan xen; một response có ý nghĩa hợp lệ vẫn có thể bị từ chối do thiếu metadata backend có thể suy ra.

**Sau:** provider có thể trả về `decisions` với semantics `accept`, `revise`, `no_error` hoặc `unresolved`, exact evidence quote và phần nội dung revision cần thiết. `sentenceId`, offsets và provenance không còn bắt buộc khi backend xác định duy nhất được từ Candidate Registry, sentence map và exact quote. Candidate/hypothesis identity chỉ được suy ra khi không mơ hồ; trường hợp có nhiều hypothesis khả dĩ bị từ chối với diagnostic field/reason cụ thể. `revise` có thể gắn vào nhiều candidate chỉ khi decomposition chứng minh đầy đủ các anchor thay đổi, không overlap và không ghi đè một decision explicit khác.

Contract canonical nội bộ vẫn giữ offsets, anchor, candidate/hypothesis identity, evidence và provenance để grounding/resolver dùng. `unifiedDecisions` cùng legacy `verifications` tiếp tục được chấp nhận ở compatibility boundary; Legacy Pipeline chưa bị xóa.

### 10.2 Field đã rút gọn và logic dư thừa

- Rút khỏi yêu cầu provider bắt buộc: `sentenceId`, source offsets/anchor offsets và provenance được backend suy ra an toàn. `candidateId`/`hypothesisId` vẫn cần khi context không đủ để xác định duy nhất.
- Hỗ trợ envelope mới `decisions` và alias `unifiedDecisions`; backend chuẩn hóa cả envelope lẫn record trước khi resolver đọc.
- Chuẩn hóa semantic review compact `{passed, reasonVi}` về nội bộ; không coi review thất bại là accept/revise. Dạng verbose cũ vẫn parse để giữ compatibility.
- Thay việc dựa vào provider-authored offsets/identity bằng exact quote grounding và ownership kiểm tra với registry; rejection trả diagnostics `field` và `reason`, không đưa source text/provider payload vào diagnostic.
- Revision fan-out dùng `decomposeRevision`/atomic edit hiện có. Candidate suy ra không thừa hưởng `knowledgeReferences` thuộc candidate nguồn; provenance được tạo lại theo candidate đích.
- Chuyển `WritingDecisionEvidence` và `WritingDecisionRevision` sang `types.ts`, loại dependency ngược Registry → Contract; Contract chỉ còn type dependency theo chiều Registry.
- Giữ một verification call hiện có; test end-to-end xác nhận tổng hai logical AI calls không tăng.

**Đánh giá độ phức tạp:** provider-facing response đơn giản hơn và duplicate identity/offset/provenance decision được chuyển về một normalization boundary hiện hữu. Tuy nhiên contract giữ parser legacy, grounding, diagnostics và inference cùng nhau trong giai đoạn tương thích; file contract tăng đáng kể về LOC. Đây là phần migration/parity code còn cần đánh giá ở `UWI-07C-05`, không được xem là đã loại bỏ toàn bộ complexity của legacy path.

### 10.3 File thay đổi trong UWI-07C-01

| File | Nội dung |
|---|---|
| `lib/writing/types.ts` | Thêm shared evidence/revision types để gỡ import cycle. |
| `lib/writing/pipeline/candidate-registry.ts` | Dùng shared types, không import ngược contract. |
| `lib/writing/contracts/verification-contract.ts` | Parse contract compact/legacy, suy ra metadata an toàn, exact-ground decisions, fan-out revision đã chứng minh và field-level rejection diagnostics. |
| `lib/writing/pipeline/verification-stage.ts` | Prompt provider dùng `decisions` compact; vẫn giữ một verification call và gửi candidate context cần thiết, không đòi sentence identity. |
| `lib/writing/assess.ts` | Đưa envelope qua normalization, ghi contract rejection diagnostics trong audit log development, giữ native/legacy reconciliation. |
| `tests/writing-candidate-registry.test.ts` | Regression cho quote-only identity, hypothesis ambiguity, semantic rejection, multi-candidate revision và provenance. |
| `tests/writing-feedback-assessment.test.ts` | End-to-end mock với compact response, legacy envelope compatibility, feedback projection và số logical calls không đổi. |

### 10.4 LOC trước/sau

LOC trước lấy từ snapshot audit mục 3, sau là số dòng hiện tại; chỉ so sánh các file production đã sửa, không gồm tests và không tính phần UWI-07B vào biến động sau audit.

| File | Trước | Sau | Thay đổi |
|---|---:|---:|---:|
| `lib/writing/types.ts` | 155 | 164 | +9 |
| `lib/writing/pipeline/candidate-registry.ts` | 254 | 258 | +4 |
| `lib/writing/contracts/verification-contract.ts` | 380 | 853 | +473 |
| `lib/writing/pipeline/verification-stage.ts` | 264 | 266 | +2 |
| `lib/writing/assess.ts` | 484 | 491 | +7 |
| **Tổng** | **1,537** | **2,032** | **+495** |

LOC tăng chủ yếu ở contract do parser compact/legacy, exact grounding, inference và diagnostics được đặt tại cùng boundary; vậy nên mục tiêu đơn giản hóa provider contract đã đạt nhưng giảm tổng LOC chưa đạt. Không báo cáo số LOC trước/sau của test vì audit baseline không đếm test file.

### 10.5 Kiểm thử thực tế

- `npm run typecheck` — **PASS**, `tsc --noEmit` exit code 0.
- `npm run test:writing` — **PASS**, 254 tests passed, 0 failed.
- `git diff --check` — **PASS**, không phát hiện whitespace errors trước cập nhật báo cáo; chạy lại sau chỉnh sửa báo cáo để xác nhận cuối.
- Regression tests là **mock/unit/integration tests**, không gọi live AI provider. Chúng tái hiện compact/legacy response shape và logic normalization; không thể khẳng định là byte-for-byte response từ provider thật vì runtime hiện không lưu raw provider output.

### 10.6 Live test và vấn đề còn tồn tại

- Dev app tại `http://localhost:3002` đã truy cập được, nhưng `/skills/writing` trả trạng thái yêu cầu đăng nhập và các `/api/me`, `/api/skills/writing` trả `401 Unauthorized`. Vì không có authenticated student session/API credentials, không gửi bài hoặc gọi live AI; **live AI test chưa thực hiện/không PASS**.
- Lệnh khởi động dev server riêng kết thúc với `EADDRINUSE` trên port `3002`; trang đã thử là server đang lắng nghe sẵn. Public homepage render được nhưng có một số `404` resource; đây không phải bằng chứng pipeline Writing hoạt động.
- Chưa có raw provider-response fixture/log nên regression chỉ tái hiện response contract tương ứng, chưa chứng minh đúng một response production cụ thể.
- Chưa xóa legacy compatibility path và chưa chứng minh full native/legacy migration parity. Contract LOC tăng 473 theo snapshot audit; cần xem xét tách/loại bỏ legacy parsing chỉ sau khi usage evidence và parity tests cho phép.
- Không thay đổi database schema, embeddings/Hybrid RAG, free-tier policy hoặc student-facing verification status; không thêm LLM call.

**Trạng thái:** `UWI-07C-01` triển khai xong với mock verification đạt; live provider, legacy removal và các Change ID `UWI-07C-02`–`07C-05` vẫn ngoài phạm vi/chưa hoàn tất.
