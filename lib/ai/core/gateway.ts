import "server-only";

export interface AIProvider {
  generateJson(system: string, data: unknown): Promise<unknown>;
}

// Giao thức truyền tải tương thích OpenAI; cấu hình nhà cung cấp chỉ dùng phía máy chủ.
class CompatibleProvider implements AIProvider {
  async generateJson(system: string, data: unknown): Promise<unknown> {
    const base = process.env.AI_BASE_URL;
    const model = process.env.AI_DICTIONARY_MODEL;
    const key = process.env.AI_API_KEY;
    if (!base || !model || !key) throw new Error("AI_NOT_CONFIGURED");
    const url = new URL(base.replace(/\/$/, "") + "/chat/completions");
    if (url.protocol !== "https:") throw new Error("AI_HTTPS_REQUIRED");
    const response = await fetch(url, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: [
        { role: "system", content: system },
        { role: "user", content: JSON.stringify(data) },
      ], response_format: { type: "json_object" } }),
    });
    if (!response.ok) throw new Error(`AI_HTTP_${response.status}`);
    const result = await response.json();
    const content = result?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.length > 16000) throw new Error("AI_INVALID_RESPONSE");
    return JSON.parse(content);
  }
}
export const aiGateway: AIProvider = new CompatibleProvider();
