import api from '@forge/api';
import { getSettings, getStoredApiKey } from './store';

const INTERACTIONS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const DEFAULT_GEMINI_MODEL = 'gemini-4-neon';

interface InteractionContentPart {
  type?: string;
  text?: string;
}

interface InteractionStep {
  type?: string;
  content?: InteractionContentPart[] | string;
}

export interface GeminiInteractionResponse {
  id?: string;
  status?: string;
  output_text?: string;
  steps?: InteractionStep[];
}

export async function resolveApiKey(): Promise<string | undefined> {
  const envKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (envKey) return envKey;
  const stored = await getStoredApiKey();
  return stored?.trim() || undefined;
}

export async function resolveModel(): Promise<string> {
  if (process.env.PROXY_MODEL?.trim()) return process.env.PROXY_MODEL.trim();
  const settings = await getSettings();
  return settings.model?.trim() || DEFAULT_GEMINI_MODEL;
}

export async function hasApiKey(): Promise<{ configured: boolean; source: 'env' | 'settings' | 'none'; model: string }> {
  const model = await resolveModel();
  if (process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()) {
    return { configured: true, source: 'env', model };
  }
  const stored = await getStoredApiKey();
  if (stored?.trim()) return { configured: true, source: 'settings', model };
  return { configured: false, source: 'none', model };
}

/** Extracts text from the Gemini Interactions API response timeline (`model_output` steps). */
export function extractInteractionText(data: GeminiInteractionResponse): string {
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text;
  }
  const modelSteps = (data.steps ?? []).filter((s) => s.type === 'model_output');
  const lastStep = modelSteps.at(-1);
  if (!lastStep) return '';
  if (typeof lastStep.content === 'string') return lastStep.content;
  return (lastStep.content ?? [])
    .filter((part) => (part.type === 'text' || !part.type) && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .join('');
}

/** Calls Google Gemini via the Interactions API and parses the JSON object in its reply. */
export async function askJson<T>(system: string, prompt: string, maxTokens = 2048): Promise<T> {
  const apiKey = await resolveApiKey();
  if (!apiKey) {
    throw new Error(
      'Google Gemini API key is not configured. Paste it in Proxy → Settings (encrypted in Forge KVS) or run: forge variables set --encrypt GEMINI_API_KEY <key>',
    );
  }
  const model = await resolveModel();

  const response = await api.fetch(INTERACTIONS_ENDPOINT, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'Content-Type': 'application/json',
      'Api-Revision': '2026-05-20',
    },
    body: JSON.stringify({
      model,
      store: false,
      system_instruction: `${system}\n\nReply with a single valid JSON object and nothing else.`,
      input: prompt,
      generation_config: {
        max_output_tokens: maxTokens,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini (${model}) request failed: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as GeminiInteractionResponse;
  const text = extractInteractionText(data);
  return parseJson<T>(text);
}

export function parseJson<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(`No JSON object in Gemini reply: ${text.slice(0, 200)}`);
  return JSON.parse(candidate.slice(start, end + 1)) as T;
}
