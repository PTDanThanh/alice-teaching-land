import { generateJSON } from '../lib/ai/provider';
import { assessLLMFirst, reviewLLMFirst, parseAssessment, instructions, type Generate, type Input } from '../lib/writing/experimental/llm-first';
const generate: Generate = async (system, data, validate, provider) => {
  const env = { ...process.env, AI_WRITING_ASSESSMENT_PRIMARY: provider, AI_WRITING_ASSESSMENT_FALLBACK: provider };
  return generateJSON('writing-assessment', system, data, raw => {
    try { return validate(raw); } catch (error) { console.error('LFA validation:', error instanceof Error ? error.message : 'unknown'); throw error; }
  }, env);
};
async function main() {
  const input = JSON.parse(process.argv[2] ?? '{}') as Input;
  if (!['en','fr'].includes(input.language) || !/^[ABC][12]$/.test(input.level)) throw new Error('Expected JSON with text, language, level');
  const primary = process.env.WRITING_LFA_PRIMARY === "gemini" ? "gemini" : "groq";
  const secondary = primary === "groq" ? "gemini" : "groq";
  const start = Date.now();
  let direct;
  try {
    direct = await assessLLMFirst(input, generate, 'direct', [], primary);
    console.log(JSON.stringify({ mode: 'direct', durationMs: Date.now()-start, result: direct }));
  } catch (error) { console.error('direct', error instanceof Error ? error.name : 'failed'); }
  const reviewStart = Date.now();
  try {
    const result = direct ? await reviewLLMFirst(input, generate, direct, direct.providers[0]) : await generate(instructions, input, raw => parseAssessment(input.text, raw), secondary).then(r => ({...r.value, providers:[r.provider], logicalCalls:2, outcome:'independent'}));
    console.log(JSON.stringify({ mode: 'review', durationMs: Date.now()-start, reviewDurationMs: Date.now()-reviewStart, result }));
    if (result.outcome === 'fallback') process.exitCode = 1;
  } catch (error) { console.error('review', error instanceof Error ? error.name : 'failed'); process.exitCode = 1; }
}
void main().catch(error => { console.error("LFA benchmark failed", error instanceof Error ? error.message : "unknown"); process.exitCode = 1; });
