import 'server-only';
import { AIError, type AITask, type ProviderId } from './types';
const ids = ['groq','gemini','openai'] as const;
function list(value: string): ProviderId[] {
  const parts = value.split(',').map(x => x.trim()).filter(Boolean);
  if (parts.some(x => !ids.includes(x as ProviderId))) throw new AIError('AI_INVALID_PROVIDER');
  return [...new Set(parts)] as ProviderId[];
}
function integer(value: string | undefined, fallback: number, min: number, max: number) {
  const n = Number(value ?? fallback);
  if (!Number.isInteger(n) || n < min || n > max) throw new AIError('AI_INVALID_LIMIT');
  return n;
}
export function readConfig(task: AITask, env = process.env) {
  const prefix = 'AI_' + task.toUpperCase().replace(/-/g,'_');
  if (env.AI_ENABLED !== 'true' || env[`${prefix}_ENABLED`] !== 'true') throw new AIError('AI_DISABLED');
  // V3 intentionally has no paid execution path. Account-side billing must also be disabled.
  if (env.AI_FREE_TIER_ONLY !== 'true' || env.AI_ALLOW_PAID_PROVIDER !== 'false' || env.AI_MONTHLY_BUDGET_USD !== '0') throw new AIError('AI_BUDGET_POLICY_REQUIRED');
  const enabled = list(env.AI_ENABLED_PROVIDERS ?? 'groq,gemini');
  const verified = list(env.AI_CONFIRMED_FREE_PROVIDERS ?? '');
  const route = list([env[`${prefix}_PRIMARY`] ?? env.AI_LLM_PROVIDER ?? env.AI_DEFAULT_PROVIDER ?? 'groq',env[`${prefix}_FALLBACK`] ?? env.AI_FALLBACK_PROVIDER ?? 'gemini'].join(','));
  const providers = route.filter(id => id !== 'openai' && enabled.includes(id) && verified.includes(id)).flatMap(id => {
    const key = env[`${id.toUpperCase()}_API_KEY`]?.trim();
    const model = (env[`${prefix}_${id.toUpperCase()}_MODEL`] ?? (id === env.AI_LLM_PROVIDER ? env.AI_LLM_MODEL : undefined) ?? (id === env.AI_FALLBACK_PROVIDER ? env.AI_FALLBACK_MODEL : undefined) ?? env[`${id.toUpperCase()}_MODEL`])?.trim();
    return key && model ? [{id,key,model}] : [];
  });
  if (!providers.length) throw new AIError('AI_NO_FREE_PROVIDER');
  return { providers, totalTimeoutMs: integer(env.AI_TOTAL_REQUEST_TIMEOUT_MS,25000,1000,120000), timeoutMs: integer(env.AI_REQUEST_TIMEOUT_MS,20000,1000,60000), maxRetries: integer(env.AI_MAX_RETRIES,1,0,2), maxTokens: integer(env.AI_MAX_OUTPUT_TOKENS,2048,128,8192) };
}
