// Process-local, writing-only cooldown. No credentials or student content stored.
export function createProviderCooldown(now = Date.now) {
  const until = new Map<string, number>();
  return async function run<T>(provider: string, request: () => Promise<T>, onBlocked?: (remaining: number) => void): Promise<T> {
    const remaining = (until.get(provider) ?? 0) - now();
    if (remaining > 0) { try { onBlocked?.(remaining); } catch {} throw Object.assign(new Error('AI_RATE_LIMITED'), { code: 'AI_RATE_LIMITED', retryAfterMs: remaining }); }
    try { return await request(); }
    catch (error) {
      const e = error as { code?: string; message?: string; retryAfterMs?: number } | null;
      if (e && ['AI_RATE_LIMITED','AI_HTTP_429'].includes(e.code ?? e.message ?? '')) {
        const hint = e.retryAfterMs;
        const delay = typeof hint === 'number' && Number.isFinite(hint) && hint > 0 ? Math.max(1000, hint) : 60000;
        until.set(provider, Math.max(until.get(provider) ?? 0, now() + delay));
      }
      throw error;
    }
  };
}
export const withProviderCooldown = createProviderCooldown();
