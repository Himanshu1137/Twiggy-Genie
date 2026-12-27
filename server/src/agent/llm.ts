import { CONFIG } from '../config.js';

export interface ActiveLlmProvider {
  provider: 'gemini' | 'groq' | 'openrouter' | 'openai' | 'fallback';
  model: string;
  apiKey: string;
  baseUrl?: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
}

export function detectLlmProvider(): ActiveLlmProvider {
  if (CONFIG.forceAgentMode === 'fallback') {
    return {
      provider: 'fallback',
      model: 'twiggy-policy-engine-v1',
      apiKey: '',
      inputCostPer1M: 0,
      outputCostPer1M: 0,
    };
  }
  if (CONFIG.geminiApiKey) {
    return {
      provider: 'gemini',
      model: CONFIG.geminiModel,
      apiKey: CONFIG.geminiApiKey,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
    };
  }
  if (CONFIG.groqApiKey) {
    return {
      provider: 'groq',
      model: CONFIG.groqModel,
      apiKey: CONFIG.groqApiKey,
      baseUrl: 'https://api.groq.com/openai/v1',
      inputCostPer1M: 0.59,
      outputCostPer1M: 0.79,
    };
  }
  if (CONFIG.openRouterApiKey) {
    return {
      provider: 'openrouter',
      model: CONFIG.openRouterModel,
      apiKey: CONFIG.openRouterApiKey,
      baseUrl: 'https://openrouter.ai/api/v1',
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
    };
  }
  if (CONFIG.openaiApiKey) {
    return {
      provider: 'openai',
      model: CONFIG.openaiModel,
      apiKey: CONFIG.openaiApiKey,
      baseUrl: 'https://api.openai.com/v1',
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
    };
  }
  return {
    provider: 'fallback',
    model: 'twiggy-policy-engine-v1',
    apiKey: '',
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  };
}

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface OpenAiToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmResponse {
  message: ChatCompletionMessage;
  usage: { promptTokens: number; completionTokens: number };
}

export async function callOpenAiCompatibleChat(
  provider: ActiveLlmProvider,
  messages: ChatCompletionMessage[],
  tools: OpenAiToolDef[]
): Promise<LlmResponse> {
  const url = `${provider.baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${provider.apiKey}`,
  };
  if (provider.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://twiggy-genie.local';
    headers['X-Title'] = 'Twiggy Genie';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: provider.model,
      messages,
      tools,
      tool_choice: 'auto',
      temperature: 0.2,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`LLM API error (${provider.provider} ${res.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: ChatCompletionMessage }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const msg = json.choices?.[0]?.message;
  if (!msg) {
    throw new Error(`LLM returned no message choice (${provider.provider}).`);
  }

  return {
    message: msg,
    usage: {
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
    },
  };
}

