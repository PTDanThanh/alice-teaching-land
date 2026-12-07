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

import { parseUnifiedDecision } from "../lib/writing/contracts/verification-contract";
const decisionSemanticReview = {
  grammar: "pass" as const,
  meaning: "pass" as const,
  scope: "pass" as const,
  completeness: "pass" as const,
  participants: "preserved" as const,
  polarity: "preserved" as const,
  actions: "preserved" as const,
  intent: "preserved" as const,
  reasonVi: "The correction preserves the original participants and intent.",
};
const decisionIdentity = { candidateId: "c1", sentenceId: "s1", semanticReview: decisionSemanticReview };
const decisionEvidence = { ...anchor, reasonVi: "Evidence for the selected occurrence" };
test("UWI04 phase 1 distinguishes accepted, revised, no-error and unresolved decisions", () => {
  const accept = { ...decisionIdentity, kind: "accept", hypothesisId: "h1", evidence: decisionEvidence };
  assert.deepEqual(parseUnifiedDecision(accept), accept);
  const revision = { anchor, replacement: "eating", category: "grammar", errorCode: "GRAM_VERB_FORM", explanationVi: "Verb complement" };
  const revised = { ...accept, kind: "revise", revision };
  assert.deepEqual(parseUnifiedDecision(revised), revised);
  assert.ok(Object.isFrozen(parseUnifiedDecision(revised)));
  assert.equal(parseUnifiedDecision({ ...decisionIdentity, kind: "no_error", evidence: decisionEvidence })?.kind, "no_error");
  for (const reason of ["incorrect_correction", "incomplete_correction", "insufficient_evidence", "classification_uncertain", "dependent_corrections"]) {
    assert.equal(parseUnifiedDecision({ ...decisionIdentity, kind: "unresolved", reason })?.kind, "unresolved");
  }
});
test("UWI04 phase 1 rejects contradictory or malformed decisions without treating provider failure as a verdict", () => {
  const accept = { ...decisionIdentity, kind: "accept", hypothesisId: "h1", evidence: decisionEvidence };
  for (const value of [null, { ...accept, hypothesisId: "" }, { ...accept, evidence: undefined },
    { ...accept, revision: {} }, { ...accept, kind: "no_error" }, { ...accept, kind: "provider_unavailable" },
    { ...accept, semanticReview: undefined },
    { ...accept, semanticReview: { ...decisionSemanticReview, meaning: "fail" } },
    ...(["participants", "polarity", "actions", "intent"] as const)
      .map(field => ({ ...accept, semanticReview: { ...decisionSemanticReview, [field]: "changed" } })),
    { ...accept, kind: "unresolved", reason: "incorrect_correction" },
    { ...accept, evidence: { ...decisionEvidence, end: 99 } },
    { ...accept, kind: "revise", revision: { anchor, replacement: "eating", category: "grammar", errorCode: "SPELL_TYPO", explanationVi: "Wrong code" } }]) {
    assert.equal(parseUnifiedDecision(value), undefined);
  }
  assert.equal(parseUnifiedDecision({ ...accept, kind: "revise", revision: { anchor, replacement: "", category: "grammar", explanationVi: "Delete redundant word" } })?.kind, "revise");
});

import { groundUnifiedDecision, readUnifiedDecisionBatch, projectLegacyDecisions } from "../lib/writing/contracts/verification-contract";
const decisionSentences = [{sentenceId: "s1", start: 0, end: text.length}];
test("UWI04 phase 2 grounds exact evidence and candidate-local hypothesis identity", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a,b]);
  const accept = {...decisionIdentity, kind: "accept", hypothesisId: "h1", evidence: decisionEvidence};
  assert.equal(groundUnifiedDecision(accept, registry, text, decisionSentences)?.kind, "accept");
  assert.equal(groundUnifiedDecision({...accept, hypothesisId: "h2"}, registry, text, decisionSentences), undefined);
  assert.equal(groundUnifiedDecision({...accept, hypothesisId: "unknown"}, registry, text, decisionSentences), undefined);
  assert.equal(groundUnifiedDecision({...accept, evidence: {...decisionEvidence, quote: "xxxxxx"}}, registry, text, decisionSentences), undefined);
  assert.equal(groundUnifiedDecision({...accept, sentenceId: "s2"}, registry, text, decisionSentences), undefined);
});
test("UWI04 phase 2 rejects revision outside grounded evidence", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a]);
  const revised = {...decisionIdentity, kind: "revise", hypothesisId: "h1", evidence: decisionEvidence, revision: {anchor: b.anchor, replacement: "like eating", category: "grammar", explanationVi: "Verb form"}};
  assert.equal(groundUnifiedDecision(revised, registry, text, decisionSentences), undefined);
  assert.equal(groundUnifiedDecision({...revised, evidence: {...b.anchor, reasonVi: decisionEvidence.reasonVi}}, registry, text, decisionSentences)?.kind, "revise");
});
test("UWI04 phase 3 duplicate decisions cannot select a winner", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a]);
  const accept = {...decisionIdentity, kind: "accept", hypothesisId: "h1", evidence: decisionEvidence};
  assert.equal(readUnifiedDecisionBatch([accept], registry, text, decisionSentences).length, 1);
  assert.deepEqual(readUnifiedDecisionBatch([accept, {...accept, kind: "no_error"}], registry, text, decisionSentences), []);
});
test("UWI04 phase 3 legacy rejection never becomes no_error and shadow projection never commits", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a]);
  const record = {feedbackId: "c1", sentenceId: "s1", correction: {verdict: "rejected", reasonCode: "SEMANTIC_MISMATCH", evidenceQuote: anchor.quote, reasonVi: decisionEvidence.reasonVi}};
  assert.equal(projectLegacyDecisions([record], [], registry, text, decisionSentences)[0].kind, "unresolved");
  assert.equal(registry.get("c1")?.resolution.kind, "pending");
  const f = {id: "c1", revisionId: "r1", kind: "language_error" as const, status: "open" as const, severity: "minor" as const, category: a.category, anchor, replacement: a.replacement, explanationVi: a.explanationVi, verificationStatus: "verified" as const};
  assert.equal(projectLegacyDecisions([{...record, correction: {...record.correction, verdict: "confirmed"}}], [f], registry, text, decisionSentences)[0].kind, "accept");
  assert.equal(registry.get("c1")?.resolution.kind, "pending");
});

import { planUnifiedResolutions, commitUnifiedResolutions } from "../lib/writing/pipeline/correction-resolver";
test("UWI05 selects grounded hypothesis and commits immutable terminal state", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a,b]);
  const d = {...decisionIdentity,kind:"accept",hypothesisId:"h2",evidence:{...b.anchor,reasonVi:decisionEvidence.reasonVi}};
  const p = planUnifiedResolutions(r,text,decisionSentences,[d],()=>true);
  assert.equal(r.get("c1")?.resolution.kind,"pending");
  commitUnifiedResolutions(r,p);
  assert.equal(r.get("c1")?.resolution.kind,"accepted");
  assert.throws(()=>commitUnifiedResolutions(r,p));
});
test("UWI05 competing accepted replacements are suppressed without order preference", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]); r.register("c2","s1",anchor,[{...a,id:"h3",replacement:"to eat"}]);
  const d = {...decisionIdentity,kind:"accept",hypothesisId:"h1",evidence:decisionEvidence};
  const p = planUnifiedResolutions(r,text,decisionSentences,[d,{...d,candidateId:"c2",hypothesisId:"h3"}],()=>true);
  assert.equal(p.get("c1")?.kind,"suppressed"); assert.equal(p.get("c2")?.kind,"suppressed");
});
test("UWI05 explicit incomplete correction differs from provider failure", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]);
  assert.equal(planUnifiedResolutions(r,text,decisionSentences,[{...decisionIdentity,kind:"unresolved",reason:"incomplete_correction"}],()=>true).get("c1")?.kind,"unresolved");
  assert.equal(planUnifiedResolutions(r,text,decisionSentences,[],()=>true,[],true).get("c1")?.kind,"unverified");
  assert.equal(planUnifiedResolutions(r,text,decisionSentences,[],()=>false,[],true).get("c1")?.kind,"suppressed");
});
test("UWI05 dependent group loses actionability when a member is missing", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]);
  const d = {...decisionIdentity,kind:"accept",hypothesisId:"h1",evidence:decisionEvidence};
  assert.equal(planUnifiedResolutions(r,text,decisionSentences,[d],()=>true,[["c1","missing"]]).get("c1")?.kind,"suppressed");
});

import { projectUnifiedFeedback } from "../lib/writing/pipeline/correction-resolver";
test("UWI05 native projection uses selected hypothesis and drops stale references", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a,b]);
  const d = {...decisionIdentity,kind:"accept",hypothesisId:"h2",evidence:{...b.anchor,reasonVi:decisionEvidence.reasonVi}};
  commitUnifiedResolutions(r,planUnifiedResolutions(r,text,decisionSentences,[d],()=>true));
  const f = {id:"c1",revisionId:"r1",kind:"language_error" as const,status:"open" as const,severity:"minor" as const,category:a.category,anchor,replacement:a.replacement,explanationVi:a.explanationVi};
  const result = projectUnifiedFeedback(r,[f])[0];
  assert.equal(result.kind,"language_error");
  if(result.kind === "language_error") { assert.equal(result.category,b.category); assert.equal(result.verificationStatus,"verified"); assert.equal(result.references,undefined); }
});
test("UWI05 native projection omits unresolved and no-error candidates", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]);
  commitUnifiedResolutions(r,planUnifiedResolutions(r,text,decisionSentences,[],()=>true));
  const f = {id:"c1",revisionId:"r1",kind:"language_error" as const,status:"open" as const,severity:"minor" as const,category:a.category,anchor,replacement:a.replacement,explanationVi:a.explanationVi};
  assert.deepEqual(projectUnifiedFeedback(r,[f]),[]);
});

import { createKnowledgeContext } from "../lib/writing/pipeline/knowledge-context";
const knowledgeRef = {entryId:"rule1",version:1,language:"en" as const,category:"grammar",errorCode:"GRAM_VERB_FORM"};
const knowledgeFeedback = {id:"c1",revisionId:"r1",kind:"language_error" as const,status:"open" as const,severity:"minor" as const,category:"grammar" as const,errorCode:"GRAM_VERB_FORM",anchor,replacement:"eating",explanationVi:"Verb complement",verificationStatus:"verified" as const,references:[{entryId:"rule1",version:1}]};
test("UWI06 reuses only candidate-owned relevant references for identical verified correction",()=>{
  const k = createKnowledgeContext([{feedbackId:"c1",references:[knowledgeRef,knowledgeRef]}]);
  assert.deepEqual(k.reconcile(knowledgeFeedback,knowledgeFeedback,"en"),knowledgeFeedback.references);
  assert.deepEqual(k.reconcile({...knowledgeFeedback,id:"c2"},{...knowledgeFeedback,id:"c2"},"en"),[]);
  assert.deepEqual(k.reconcile(knowledgeFeedback,knowledgeFeedback,"fr"),[]);
});
test("UWI06 revised correction or explanation cannot inherit legacy relevance",()=>{
  const k = createKnowledgeContext([{feedbackId:"c1",references:[knowledgeRef]}]);
  assert.deepEqual(k.reconcile({...knowledgeFeedback,replacement:"eaten"},knowledgeFeedback,"en"),[]);
  assert.deepEqual(k.reconcile({...knowledgeFeedback,explanationVi:"Other context"},knowledgeFeedback,"en"),[]);
  assert.deepEqual(k.reconcile({...knowledgeFeedback,verificationStatus:"unverified"},knowledgeFeedback,"en"),[]);
});
test("UWI06 newer shared version invalidates old candidate citation without granting ownership",()=>{
  const k = createKnowledgeContext([{feedbackId:"c1",references:[knowledgeRef]}],[{...knowledgeRef,version:2}]);
  assert.deepEqual(k.reconcile(knowledgeFeedback,knowledgeFeedback,"en"),[]);
});

import { alternateRetrievalHypotheses, createHypothesisRetrievalBudget } from "../lib/writing/pipeline/knowledge-context";
test("UWI06 phase 2 retrieves distinct alternate classifications only", () => {
  const primary = { ...a, category: "spelling" as const, errorCode: "SPELL_TYPO" };
  const alternate = { ...b, category: "grammar" as const, errorCode: "GRAM_VERB_FORM" };
  assert.deepEqual(alternateRetrievalHypotheses([primary, alternate, {...alternate,id:"duplicate"}], primary), [alternate]);
});
test("UWI06 phase 2 shares a hard extra lookup budget", () => {
  const budget = createHypothesisRetrievalBudget(99);
  assert.deepEqual(Array.from({length:6},()=>budget.reserve()),[true,true,true,true,false,false]);
});

import { sameKnowledgeCorrection } from "../lib/writing/pipeline/knowledge-context";
test("UWI06 native citation requires candidate ownership and contextual relevance claim",()=>{
  const k = createKnowledgeContext([{feedbackId:"c1",references:[knowledgeRef]}]);
  const raw = {candidateId:"c1",kind:"revise",knowledgeReferences:[{...knowledgeRef,reasonVi:"The governing verb requires this complement."},{entryId:"invented",version:1,reasonVi:"A fabricated reference claim."}]};
  assert.deepEqual(k.nativeReferences(knowledgeFeedback,"en",[raw]),knowledgeFeedback.references);
  assert.deepEqual(k.nativeReferences(knowledgeFeedback,"fr",[raw]),[]);
  assert.deepEqual(k.nativeReferences(knowledgeFeedback,"en",[raw,raw]),[]);
  assert.deepEqual(k.nativeReferences({...knowledgeFeedback,errorCode:"GRAM_TENSE"},"en",[raw]),[]);
});
test("UWI06 native references cannot survive a newer observed version or unverified outcome",()=>{
  const k = createKnowledgeContext([{feedbackId:"c1",references:[knowledgeRef]}],[{...knowledgeRef,version:2}]);
  const raw = [{candidateId:"c1",kind:"accept",knowledgeReferences:[{...knowledgeRef,reasonVi:"The governing verb requires this complement."}]}];
  assert.deepEqual(k.nativeReferences(knowledgeFeedback,"en",raw),[]);
  assert.deepEqual(createKnowledgeContext([{feedbackId:"c1",references:[knowledgeRef]}]).nativeReferences({...knowledgeFeedback,verificationStatus:"unverified"},"en",raw),[]);
});
test("UWI06 final correction identity includes explanation and exact anchor",()=>{
  assert.equal(sameKnowledgeCorrection(knowledgeFeedback,knowledgeFeedback),true);
  assert.equal(sameKnowledgeCorrection({...knowledgeFeedback,explanationVi:"Changed"},knowledgeFeedback),false);
  assert.equal(sameKnowledgeCorrection({...knowledgeFeedback,replacement:"eaten"},knowledgeFeedback),false);
});

import { summarizePipelineAudit } from "../lib/writing/pipeline/pipeline-audit";
test("UWI07 audit separates resolver suppression from final and UI losses", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a]);
  registry.resolve("c1", {kind:"suppressed", reason:"dependent_corrections"});
  const audit = summarizePipelineAudit(registry, [], []);
  assert.equal(audit.resolutions["suppressed:dependent_corrections"], 1);
  assert.equal(audit.visibleLanguageCount, 0);
  assert.equal(audit.removedAfterResolution, 0);
});

import { prepareNativeDecisions } from "../lib/writing/contracts/verification-contract";
test("UWI07 unique evidence quote resolves server-side offsets", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]);
  const raw = [{...decisionIdentity,kind:"accept",hypothesisId:"h1",evidence:{quote:anchor.quote,reasonVi:decisionEvidence.reasonVi}}];
  const p = prepareNativeDecisions(raw,r,text,decisionSentences);
  assert.equal(p.diagnostics.grounded_decision,1);
  assert.equal(readUnifiedDecisionBatch(p.records,r,text,decisionSentences).length,1);
});
test("UWI07 explicit wrong offsets are not repaired", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]);
  const p = prepareNativeDecisions([{...decisionIdentity,kind:"accept",hypothesisId:"h1",evidence:{...decisionEvidence,start:0,end:6}}],r,text,decisionSentences);
  assert.equal(p.diagnostics.invalid_grounding,1);
});
test("UWI-07C-01 accepts quote-only decisions and derives a unique candidate identity", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a]);
  const prepared = prepareNativeDecisions([{
    kind: "no_error",
    evidence: { quote: anchor.quote, reasonVi: "The exact source phrase is grammatically acceptable." },
  }], registry, text, decisionSentences);
  assert.equal(prepared.diagnostics.inferred_candidate_identity, 1);
  assert.equal(prepared.diagnostics.inferred_sentence_identity, 1);
  assert.equal(prepared.diagnostics.inferred_evidence_offsets, 1);
  assert.equal(prepared.diagnostics.grounded_decision, 1);
  assert.deepEqual(prepared.rejections, []);
  assert.equal(readUnifiedDecisionBatch(prepared.records, registry, text, decisionSentences)[0]?.kind, "no_error");
});
test("UWI-07C-01 derives unambiguous accept provenance but rejects competing hypotheses", () => {
  const semanticReview = {
    passed: true,
    reasonVi: "The correction preserves the original participants and intent.",
  };
  const uniqueRegistry = new CandidateRegistry(text);
  uniqueRegistry.register("c1", "s1", anchor, [a]);
  const unique = prepareNativeDecisions([{
    candidateId: "c1",
    kind: "accept",
    evidence: { quote: anchor.quote, reasonVi: "The exact candidate phrase is grounded." },
    semanticReview,
  }], uniqueRegistry, text, decisionSentences);
  assert.equal(unique.diagnostics.inferred_accept_provenance, 1);
  assert.equal(readUnifiedDecisionBatch(unique.records, uniqueRegistry, text, decisionSentences)[0]?.kind, "accept");

  const competingRegistry = new CandidateRegistry(text);
  competingRegistry.register("c1", "s1", anchor, [
    a,
    { ...a, id: "h2", replacement: "to eat", category: "grammar" },
  ]);
  const competing = prepareNativeDecisions([{
    candidateId: "c1",
    kind: "accept",
    evidence: { quote: anchor.quote, reasonVi: "The exact candidate phrase is grounded." },
    semanticReview,
  }], competingRegistry, text, decisionSentences);
  assert.ok(competing.rejections.some(rejection =>
    rejection.field === "hypothesisId" && rejection.reason === "ambiguous_hypothesis",
  ));
  assert.equal(readUnifiedDecisionBatch(competing.records, competingRegistry, text, decisionSentences).length, 0);
});
test("UWI-07C-01 infers provenance and fans one complete quote-only revision out to changed candidates", () => {
  const source = "She decided studying harder and improving her writing skills.";
  const corrected = "She decided to study harder and improve her writing skills.";
  const sentence = [{ sentenceId: "s1", start: 0, end: source.length }];
  const firstAnchor = { start: source.indexOf("studying"), end: source.indexOf("studying") + "studying".length, quote: "studying" };
  const secondAnchor = { start: source.indexOf("improving"), end: source.indexOf("improving") + "improving".length, quote: "improving" };
  const registry = new CandidateRegistry(source);
  registry.register("c1", "s1", firstAnchor, [{
    ...a, id: "h1", anchor: firstAnchor, replacement: "to study", category: "grammar",
  }]);
  registry.register("c2", "s1", secondAnchor, [{
    ...a, id: "h2", anchor: secondAnchor, replacement: "improve", category: "grammar",
  }]);
  const prepared = prepareNativeDecisions({
    decisions: [{
      candidateId: "c1",
      kind: "revise",
      evidence: { quote: source, reasonVi: "The full source span grounds the dependent corrections." },
      semanticReview: { passed: true, reasonVi: "Both coordinated actions and the original intent are preserved." },
      revision: {
        quote: source,
        replacement: corrected,
        explanationVi: "The coordinated verb forms are corrected together.",
      },
    }],
  }, registry, source, sentence);
  assert.deepEqual(prepared.rejections, []);
  assert.equal(prepared.diagnostics.inferred_sentence_identity, 1);
  assert.equal(prepared.diagnostics.inferred_evidence_offsets, 1);
  assert.equal(prepared.diagnostics.inferred_revision_anchor_offsets, 1);
  assert.equal(prepared.diagnostics.inferred_revision_provenance, 1);
  assert.equal(prepared.diagnostics.expanded_revision_member, 1);
  const decisions = readUnifiedDecisionBatch(prepared.records, registry, source, sentence);
  assert.deepEqual(decisions.map(decision => decision.candidateId), ["c1", "c2"]);
  const plan = planUnifiedResolutions(registry, source, sentence, prepared.records, () => true);
  commitUnifiedResolutions(registry, plan);
  const feedback = projectUnifiedFeedback(registry, [
    { id: "c1", revisionId: "r1", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", anchor: firstAnchor, replacement: "to study" },
    { id: "c2", revisionId: "r1", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", anchor: secondAnchor, replacement: "improve" },
  ]);
  assert.equal(feedback.length, 1);
  const correction = feedback[0];
  assert.ok(correction?.kind === "language_error" && correction.anchor && correction.replacement !== undefined);
  assert.equal(source.slice(0, correction.anchor.start) + correction.replacement +
    source.slice(correction.anchor.end), corrected);
});
test("UWI-07C-01 reports exact contract field and reason without accepting failed semantic review", () => {
  const registry = new CandidateRegistry(text);
  registry.register("c1", "s1", anchor, [a]);
  const prepared = prepareNativeDecisions({
    decisions: [{
      candidateId: "c1",
      kind: "revise",
      evidence: { quote: anchor.quote, reasonVi: "Evidence identifies the candidate anchor." },
      semanticReview: { passed: false, reasonVi: "The proposed revision changes the original intent." },
      revision: { replacement: "eaten", explanationVi: "A revised form." },
    }],
  }, registry, text, decisionSentences);
  assert.equal(prepared.diagnostics.invalid_contract, 1);
  assert.ok(prepared.rejections.some(rejection =>
    rejection.candidateId === "c1" &&
    rejection.field === "semanticReview.passed" &&
    rejection.reason === "semantic_check_not_passed",
  ));
});

import { recoverNativeDecisions } from "../lib/writing/contracts/verification-contract";
test("UWI07 recovers grounded verified revision when native contract is malformed", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]);
  const revision = parseUnifiedDecision({...decisionIdentity,kind:"revise",hypothesisId:"h1",evidence:decisionEvidence,revision:{anchor,replacement:"eating",category:"grammar",explanationVi:"Verb complement"}})!;
  const raw = [{...decisionIdentity,kind:"revise"}];
  const recovered = recoverNativeDecisions(raw,[revision],r,text,decisionSentences);
  assert.equal(recovered.recoveredIds.size,1);
  const plan = planUnifiedResolutions(r,text,decisionSentences,recovered.records,()=>true);
  assert.equal(plan.get("c1")?.kind,"accepted");
  assert.equal(planUnifiedResolutions(r,text,decisionSentences,recovered.records,()=>false).get("c1")?.kind,"suppressed");
});
test("UWI07 recovery preserves explicit unresolved, duplicate and ungrounded native decisions", () => {
  const r = new CandidateRegistry(text); r.register("c1","s1",anchor,[a]);
  const accept = parseUnifiedDecision({...decisionIdentity,kind:"accept",hypothesisId:"h1",evidence:decisionEvidence})!;
  for (const raw of [[{...decisionIdentity,kind:"unresolved",reason:"incomplete_correction"}], [accept,accept], [{...accept,evidence:{...decisionEvidence,quote:"xxxxxx"}}]]) {
    assert.equal(recoverNativeDecisions(raw,[accept],r,text,decisionSentences).recoveredIds.size,0);
  }
  assert.equal(recoverNativeDecisions([], [accept],r,text,decisionSentences).recoveredIds.size,1);
});

test("UWI07B legacy recovery prefers a shared complete revision over partial native accepts", () => {
  const source = "I like eatted apples.";
  const sentence = [{sentenceId:"s1",start:0,end:source.length}];
  const firstAnchor = {start:7,end:13,quote:"eatted"};
  const secondAnchor = {start:14,end:20,quote:"apples"};
  const registry = new CandidateRegistry(source);
  registry.register("c1","s1",firstAnchor,[{...a,id:"h1",anchor:firstAnchor,replacement:"eating"}]);
  registry.register("c2","s1",secondAnchor,[{...a,id:"h2",anchor:secondAnchor,replacement:"fruit"}]);
  const evidence = {...anchor,start:0,end:source.length,quote:source,reasonVi:"The complete construction supports this correction."};
  const native = [
    {candidateId:"c1",sentenceId:"s1",kind:"accept",hypothesisId:"h1",evidence,semanticReview:decisionSemanticReview},
    {candidateId:"c2",sentenceId:"s1",kind:"accept",hypothesisId:"h2",evidence,semanticReview:decisionSemanticReview},
  ];
  const revision = {
    anchor:{start:0,end:source.length,quote:source},
    replacement:"I like eating fruit.",
    category:"grammar" as const,
    explanationVi:"Dạng động từ và danh từ được sửa đồng bộ.",
  };
  const legacy = [
    {candidateId:"c1",sentenceId:"s1",kind:"revise" as const,hypothesisId:"h1",evidence,revision,semanticReview:decisionSemanticReview},
    {candidateId:"c2",sentenceId:"s1",kind:"revise" as const,hypothesisId:"h2",evidence,revision,semanticReview:decisionSemanticReview},
  ];
  const recovered = recoverNativeDecisions(native,legacy,registry,source,sentence);
  assert.deepEqual([...recovered.recoveredIds].sort(),["c1","c2"]);
  const plan = planUnifiedResolutions(registry,source,sentence,recovered.records,()=>true);
  const companion = plan.get("c2");
  if(companion?.kind !== "suppressed" || companion.reason !== "dependent_corrections" ||
      !("coalescedIntoCandidateId" in companion)) throw new Error("EXPECTED_COALESCED_COMPANION");
  assert.equal(companion.coalescedIntoCandidateId,"c1");
  commitUnifiedResolutions(registry,plan);
  const committedCompanion = registry.get("c2")?.resolution;
  if(committedCompanion?.kind !== "suppressed" || committedCompanion.reason !== "dependent_corrections" ||
      !("coalescedIntoCandidateId" in committedCompanion)) throw new Error("EXPECTED_COMMITTED_COALESCED_COMPANION");
  assert.equal(committedCompanion.coalescedIntoCandidateId,"c1");
  const originals = ["c1","c2"].map((id,index) => ({
    id, revisionId:"r1", status:"open" as const, kind:"language_error" as const,
    category:"grammar" as const, severity:"minor" as const,
    explanationVi:"Test", anchor:index === 0 ? firstAnchor : secondAnchor,
    replacement:index === 0 ? "eating" : "fruit",
  }));
  const feedback = projectUnifiedFeedback(registry,originals);
  assert.equal(feedback.length,1);
  assert.ok(feedback[0].kind === "language_error");
  if(feedback[0].kind === "language_error" && feedback[0].anchor) {
    const corrected = source.slice(0,feedback[0].anchor.start)+feedback[0].replacement+source.slice(feedback[0].anchor.end);
    assert.equal(corrected,"I like eating fruit.");
  }
});

test("UWI07B does not overwrite a complete grounded native revision with legacy output", () => {
  const source = "I like eatted apples.";
  const sentence = [{sentenceId:"s1",start:0,end:source.length}];
  const firstAnchor = {start:7,end:13,quote:"eatted"};
  const secondAnchor = {start:14,end:20,quote:"apples"};
  const registry = new CandidateRegistry(source);
  registry.register("c1","s1",firstAnchor,[{...a,id:"h1",anchor:firstAnchor,replacement:"eating"}]);
  registry.register("c2","s1",secondAnchor,[{...a,id:"h2",anchor:secondAnchor,replacement:"fruit"}]);
  const evidence = {start:0,end:source.length,quote:source,reasonVi:"The complete construction supports this correction."};
  const nativeRevision = {
    anchor:{start:0,end:source.length,quote:source},
    replacement:"I like eating fruit.",
    category:"grammar" as const,
    explanationVi:"Dạng động từ và danh từ được sửa đồng bộ.",
  };
  const native = [
    {candidateId:"c1",sentenceId:"s1",kind:"revise" as const,hypothesisId:"h1",evidence,
      revision:nativeRevision,semanticReview:decisionSemanticReview},
    {candidateId:"c2",sentenceId:"s1",kind:"accept" as const,hypothesisId:"h2",evidence,
      semanticReview:decisionSemanticReview},
  ];
  const legacyRevision = {...nativeRevision,replacement:"I like eating peaches."};
  const legacy = [
    {candidateId:"c1",sentenceId:"s1",kind:"revise" as const,hypothesisId:"h1",evidence,
      revision:legacyRevision,semanticReview:decisionSemanticReview},
    {candidateId:"c2",sentenceId:"s1",kind:"revise" as const,hypothesisId:"h2",evidence,
      revision:legacyRevision,semanticReview:decisionSemanticReview},
  ];
  const recovered = recoverNativeDecisions(native,legacy,registry,source,sentence);
  assert.equal(recovered.recoveredIds.size,0);
  const decisions = readUnifiedDecisionBatch(recovered.records,registry,source,sentence);
  const preserved = decisions.find(decision => decision.candidateId === "c1");
  assert.ok(preserved?.kind === "revise");
  if(preserved?.kind === "revise") assert.equal(preserved.revision.replacement,"I like eating fruit.");
});

test("UWI07B suppresses a shared full correction when one dependent candidate is unresolved", () => {
  const source = "I like eatted apples.";
  const sentence = [{sentenceId:"s1",start:0,end:source.length}];
  const firstAnchor = {start:7,end:13,quote:"eatted"};
  const secondAnchor = {start:14,end:20,quote:"apples"};
  const registry = new CandidateRegistry(source);
  registry.register("c1","s1",firstAnchor,[{...a,id:"h1",anchor:firstAnchor,replacement:"eating"}]);
  registry.register("c2","s1",secondAnchor,[{...a,id:"h2",anchor:secondAnchor,replacement:"fruit"}]);
  const evidence = {start:0,end:source.length,quote:source,reasonVi:"The full sentence context supports review."};
  const decision = {
    candidateId:"c1",sentenceId:"s1",kind:"revise" as const,hypothesisId:"h1",evidence,
    semanticReview:decisionSemanticReview,
    revision:{
      anchor:{start:0,end:source.length,quote:source},
      replacement:"I like eating fruit.",
      category:"grammar" as const,
      explanationVi:"Dạng động từ và danh từ được sửa đồng bộ.",
    },
  };
  const plan = planUnifiedResolutions(registry,source,sentence,[
    decision,
    {candidateId:"c2",sentenceId:"s1",kind:"unresolved",reason:"dependent_corrections"},
  ],()=>true);
  const firstResolution = plan.get("c1");
  const secondResolution = plan.get("c2");
  assert.ok(firstResolution?.kind === "suppressed" && firstResolution.reason === "dependent_corrections");
  assert.ok(secondResolution?.kind === "suppressed" && secondResolution.reason === "dependent_corrections");
  commitUnifiedResolutions(registry,plan);
  const originals = [
    {id:"c1",revisionId:"r1",status:"open" as const,kind:"language_error" as const,
      category:"grammar" as const,severity:"minor" as const,explanationVi:"Test",
      anchor:firstAnchor,replacement:"eating"},
    {id:"c2",revisionId:"r1",status:"open" as const,kind:"language_error" as const,
      category:"grammar" as const,severity:"minor" as const,explanationVi:"Test",
      anchor:secondAnchor,replacement:"fruit"},
  ];
  assert.deepEqual(projectUnifiedFeedback(registry,originals),[]);
});

test("UWI07B rejects conflicting edits against an entire coalesced correction group", () => {
  const source = "I like eatted apples.";
  const sentence = [{sentenceId:"s1",start:0,end:source.length}];
  const firstAnchor = {start:7,end:13,quote:"eatted"};
  const secondAnchor = {start:14,end:20,quote:"apples"};
  const registry = new CandidateRegistry(source);
  registry.register("c1","s1",firstAnchor,[{...a,id:"h1",anchor:firstAnchor,replacement:"eating"}]);
  registry.register("c2","s1",secondAnchor,[{...a,id:"h2",anchor:secondAnchor,replacement:"fruit"}]);
  registry.register("c3","s1",secondAnchor,[{...a,id:"h3",anchor:secondAnchor,replacement:"peaches"}]);
  const evidence = {start:0,end:source.length,quote:source,reasonVi:"The complete construction supports this correction."};
  const revision = {
    anchor:{start:0,end:source.length,quote:source},
    replacement:"I like eating fruit.",
    category:"grammar" as const,
    explanationVi:"Dạng động từ và danh từ được sửa đồng bộ.",
  };
  const plan = planUnifiedResolutions(registry,source,sentence,[
    {candidateId:"c1",sentenceId:"s1",kind:"revise",hypothesisId:"h1",evidence,revision,semanticReview:decisionSemanticReview},
    {candidateId:"c2",sentenceId:"s1",kind:"revise",hypothesisId:"h2",evidence,revision,semanticReview:decisionSemanticReview},
    {candidateId:"c3",sentenceId:"s1",kind:"accept",hypothesisId:"h3",evidence,semanticReview:decisionSemanticReview},
  ],()=>true);
  assert.deepEqual(["c1","c2","c3"].map(id => plan.get(id)?.kind),["suppressed","suppressed","suppressed"]);
  assert.ok(["c1","c2","c3"].every(id => {
    const resolution = plan.get(id);
    return resolution?.kind === "suppressed" && resolution.reason === "conflict";
  }));
});
