import assert from "node:assert/strict";
import { test } from "node:test";
import { CandidateRegistry, createRegistryCandidate, effectiveEditKey, resolvePendingCandidate, registerLegacyCandidates, projectLegacyOutcomes, commitLegacyOutcomes, readLegacyOutcomes } from "../lib/writing/pipeline/candidate-registry";
const text = "I like eatted apples.";
const anchor = { start: 7, end: 13, quote: "eatted" };
const a = { id: "h1", origin: "detection" as const, anchor, replacement: "eating", category: "spelling" as const, explanationVi: "Spelling hypothesis" };
const b = { ...a, id: "h2", anchor: { start: 2, end: 13, quote: "like eatted" }, replacement: "like eating", category: "grammar" as const };
test("effective edit identity ignores unchanged context but not replacement or position", () => {
  assert.equal(effectiveEditKey(a.anchor, a.replacement), effectiveEditKey(b.anchor, b.replacement));
  assert.notEqual(effectiveEditKey(anchor, "eating"), effectiveEditKey(anchor, "to eat"));
  assert.notEqual(effectiveEditKey(anchor, "eating"), effectiveEditKey({ ...anchor, start: 20, end: 26 }, "eating"));
});
test("candidate preserves competing hypotheses and immutable source anchors", () => {
  const candidate = createRegistryCandidate(text, "c1", "s1", anchor, [a, b, { ...a, id: "h3", replacement: "to eat" }]);
  assert.equal(candidate.hypotheses.length, 3);
  assert.equal(candidate.resolution.kind, "pending");
  assert.ok(Object.isFrozen(candidate.hypotheses[0].anchor));
  assert.throws(() => createRegistryCandidate(text, "c1", "s1", anchor, [a, a]), /INVALID_HYPOTHESIS/);
  assert.throws(() => createRegistryCandidate(text, "c1", "s1", { ...anchor, quote: "wrong" }, [a]), /INVALID_CANDIDATE/);
});
test("resolution selects only an existing hypothesis and cannot overwrite terminal state", () => {
  const candidate = createRegistryCandidate(text, "c1", "s1", anchor, [a,b]);
  assert.throws(() => resolvePendingCandidate(candidate, { kind: "unverified", hypothesisId: "missing", reason: "secondary" }), /UNKNOWN_HYPOTHESIS/);
  const resolved = resolvePendingCandidate(candidate, { kind: "unverified", hypothesisId: "h2", reason: "provider_unavailable" });
  assert.equal(candidate.resolution.kind, "pending");
  assert.equal(resolved.resolution.kind, "unverified");
  assert.throws(() => resolvePendingCandidate(resolved, { kind: "unresolved", reason: "incorrect_correction" }), /INVALID_TRANSITION/);
});
test("registry owns unique identities and commits only valid transitions", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a,b]);
  assert.throws(() => registry.register("c1", "s1", anchor, [a]), /DUPLICATE_CANDIDATE/);
  assert.throws(() => registry.register("c2", "s1", anchor, [a]), /DUPLICATE_HYPOTHESIS/);
  assert.equal(registry.values().length, 1);
  registry.resolve("c1", { kind: "unresolved", reason: "incorrect_correction" });
  assert.equal(registry.get("c1")?.resolution.kind, "unresolved");
});


test("phase 2 legacy bridge preserves revised DTO and records omitted candidates", () => {
  const f = { id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: "spelling" as const, anchor, replacement: "eating", explanationVi: "Original" };
  const registry = registerLegacyCandidates(text, [{ sentenceId: "s1", start: 0, end: text.length }], [{ item: { feedback: f, sentenceId: "s1" } }, { item: { feedback: { ...f, id: "c2" }, sentenceId: "s1" } }]);
  const revised = { ...f, category: "grammar" as const, verificationStatus: "verified" as const, explanationVi: "Revised" };
  assert.deepEqual(projectLegacyOutcomes(registry, [revised]), [revised]);
  assert.deepEqual(registry.get("c2")?.resolution, { kind: "legacy_outcome", feedback: null });
  assert.equal(registry.get("c1")?.hypotheses[0].category, "spelling");
});
test("phase 2 legacy bridge rejects sentence mismatch and preserves unsafe DTO", () => {
  const f = { id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: "spelling" as const, anchor, replacement: "eating", explanationVi: "Original" };
  const input = [{ item: { feedback: f, sentenceId: "s1" } }];
  assert.throws(() => registerLegacyCandidates(text, [{ sentenceId: "s1", start: 0, end: 5 }], input), /INVALID_LEGACY_CANDIDATE/);
  const registry = registerLegacyCandidates(text, [{ sentenceId: "s1", start: 0, end: text.length }], input);
  const unsafe = { ...f, replacement: undefined, verificationStatus: "unsafe" as const };
  assert.deepEqual(projectLegacyOutcomes(registry, [unsafe]), [unsafe]);
});

test("phase 3 outcome projection is repeatable and cannot resurrect omitted candidates", () => {
  const f = { id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: "spelling" as const, anchor, replacement: "eating", explanationVi: "Original" };
  const registry = registerLegacyCandidates(text, [{ sentenceId: "s1", start: 0, end: text.length }], [{ item: { feedback: f, sentenceId: "s1" } }, { item: { feedback: { ...f, id: "c2" }, sentenceId: "s1" } }]);
  assert.throws(() => readLegacyOutcomes(registry, ["c1"], []), /UNRESOLVED_LEGACY_OUTCOME/);
  commitLegacyOutcomes(registry, [f]);
  const result = readLegacyOutcomes(registry, ["c2", "c1"], []);
  assert.deepEqual(result, [f]);
  result[0].explanationVi = "Changed projection";
  assert.deepEqual(readLegacyOutcomes(registry, ["c1", "c2"], []), [f]);
  assert.throws(() => commitLegacyOutcomes(registry, [f]), /INVALID_LEGACY_OUTCOME/);
});

import { consolidateFeedback } from "../lib/writing/feedback-processing";
test("UWI03 preserves competing classifications through consolidation and registry", () => {
  const f = { id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: "grammar" as const, anchor, replacement: "eating", explanationVi: "Grammar" };
  const g = { ...f, id: "c2", category: "spelling" as const, explanationVi: "Spelling" };
  const items = consolidateFeedback([{ feedback: f, sentenceId: "s1" }, { feedback: g, sentenceId: "s1" }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].feedback.id, "c1");
  const registry = registerLegacyCandidates(text, [{ sentenceId: "s1", start: 0, end: text.length }], items.map(item => ({ item })));
  assert.deepEqual(registry.get("c1")?.hypotheses.map(h => h.category), ["grammar", "spelling"]);
});
test("UWI03 keeps distinct replacement edits separate and bounds duplicate hypotheses", () => {
  const f = { id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: "grammar" as const, anchor, replacement: "eating", explanationVi: "Grammar" };
  const items = consolidateFeedback([...Array.from({length: 8}, (_, i) => ({ feedback: { ...f, id: `c${i}`, explanationVi: `Reason ${i}` }, sentenceId: "s1" })), { feedback: { ...f, id: "alternative", replacement: "to eat" }, sentenceId: "s1" }]);
  assert.equal(items.length, 2);
  assert.equal(items[0].hypotheses?.length, 4);
});

import { planCompetingReplacements } from "../lib/writing/pipeline/candidate-registry";
test("UWI03 phase 2 bounds replacement groups without discarding overflow", () => {
  const registry = new CandidateRegistry(text);
  for (const [i, replacement] of ["eating", "to eat", "eaten", "eat"].entries()) {
    registry.register(`c${i}`, "s1", anchor, [{ ...a, id: `h${i}`, replacement }]);
  }
  const plan = planCompetingReplacements(registry.values());
  assert.equal(plan.groups.length, 1);
  assert.deepEqual(plan.groups[0].candidateIds, ["c0", "c1", "c2"]);
  assert.deepEqual(plan.groups[0].overflowCandidateIds, ["c3"]);
  assert.equal(registry.values().length, 4);
  assert.equal(plan.conflicts.length, 0);
  assert.ok(Object.isFrozen(plan.groups[0].candidateIds));
});
test("UWI03 phase 2 distinguishes overlap from alternatives and preserves independent edits", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a]);
  registry.register("c2", "s1", b.anchor, [{ ...b, replacement: "love eating" }]);
  const independent = { start: 14, end: 20, quote: "apples" };
  registry.register("c3", "s1", independent, [{ ...a, id: "h3", anchor: independent, replacement: "fruit" }]);
  const plan = planCompetingReplacements(registry.values());
  assert.equal(plan.groups.length, 0);
  assert.deepEqual(plan.conflicts, [{ leftId: "c1", rightId: "c2" }]);
  assert.equal(registry.values().length, 3);
});

import { projectHypothesisContext } from "../lib/writing/pipeline/candidate-registry";
test("UWI03 phase 3 projects alternative identities and bounded competing groups", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a, b]);
  registry.register("c2", "s1", anchor, [{ ...a, id: "h3", replacement: "to eat" }]);
  const projection = projectHypothesisContext(registry)!;
  assert.deepEqual(projection.groups[0].candidateIds, ["c1", "c2"]);
  assert.equal(projection.alternatives[0].candidateId, "c1");
  assert.equal(projection.alternatives[0].hypotheses[0].id, "h2");
  assert.equal(registry.get("c1")?.resolution.kind, "pending");
});
test("UWI03 phase 3 advisory budget never removes registry candidates", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a, b]);
  assert.equal(projectHypothesisContext(registry, 10), undefined);
  assert.equal(registry.get("c1")?.hypotheses.length, 2);
  assert.ok(JSON.stringify(projectHypothesisContext(registry)).length <= 4000);
});

test("UWI03 phase 4 preserves classification diversity under hypothesis budget", () => {
  const f = { id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: "spelling" as const, anchor, replacement: "eating", explanationVi: "Original" };
  const items = consolidateFeedback([...Array.from({length: 4}, (_, i) => ({feedback: {...f, id: `c${i}`, explanationVi: `Reason ${i}`}, sentenceId: "s1"})), {feedback: {...f, id: "grammar", category: "grammar" as const, explanationVi: "Verb form"}, sentenceId: "s1"}]);
  assert.equal(items[0].feedback.id, "c0");
  assert.equal(items[0].hypotheses?.length, 4);
  assert.ok(items[0].hypotheses?.some(h => h.category === "grammar"));
  assert.throws(() => createRegistryCandidate(text, "c1", "s1", anchor, Array.from({length: 5}, (_, i) => ({...a, id: `h${i}`}))), /INVALID_CANDIDATE/);
});
test("UWI03 phase 4 rejects duplicate and unknown outcome IDs before committing", () => {
  const f = { id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: "spelling" as const, anchor, replacement: "eating", explanationVi: "Original" };
  const registry = registerLegacyCandidates(text, [{sentenceId: "s1", start: 0, end: text.length}], [{item: {feedback: f, sentenceId: "s1"}}]);
  assert.throws(() => commitLegacyOutcomes(registry, [f, f]), /INVALID_LEGACY_OUTCOME_IDENTITY/);
  assert.throws(() => commitLegacyOutcomes(registry, [{...f, id: "unknown"}]), /INVALID_LEGACY_OUTCOME_IDENTITY/);
  assert.equal(registry.get("c1")?.resolution.kind, "pending");
  commitLegacyOutcomes(registry, [f]);
  const resolution = registry.get("c1")?.resolution;
  assert.ok(resolution?.kind === "legacy_outcome" && Object.isFrozen(resolution.feedback?.anchor));
  assert.deepEqual(readLegacyOutcomes(registry, ["c1"], []), [f]);
});
