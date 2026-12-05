
export type ProviderId = 'groq' | 'gemini' | 'openai';

export type AITask =
  | 'dictionary'
  | 'chatbot'
  | 'reading-assessment'
  | 'writing-assessment';

// [STAB-002A] Configurable reasoning effort.
export type AIReasoningEffort = 'low' | 'medium' | 'high';

// [STAB-002A] Optional provider-specific inference options.
export type AIInferenceOptions = {
  temperature?: number;
  reasoningEffort?: AIReasoningEffort;
};

export type AIRequest = {
  system: string;
  data: unknown;
  timeoutMs: number;
  maxTokens: number;

  // [STAB-002A]
  inference?: AIInferenceOptions;
};

export class AIError extends Error {
  constructor(
    public code: string,
    public retryable = false,
    public retryAfterMs: number | null = null
  ) {
    super(code);
    this.name = 'AIError';
  }
}

export type TokenUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

export type AIResult<T> = {
  value: T;
  provider: ProviderId;
  model: string;
  usage: TokenUsage | null;
};
