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
const decisionIdentity = { candidateId: "c1", sentenceId: "s1" };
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
