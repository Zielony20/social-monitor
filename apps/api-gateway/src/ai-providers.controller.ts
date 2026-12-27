import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Put,
} from '@nestjs/common';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export type AiScoringProviderId =
  | 'openrouter-chat'
  | 'openrouter-systemone'
  | 'openai-decisions';

export const DEFAULT_CHAT_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
export const DEFAULT_CHAT_BASE_URL = 'https://openrouter.ai/api/v1/chat/completions';

export interface AiProvidersStatusResponse {
  enabled: boolean;
  provider: AiScoringProviderId;
  model: string;
  baseUrl: string;
  configured: boolean;
  message?: string;
}

export interface AiProvidersTestResponse {
  ok: boolean;
  provider: AiScoringProviderId;
  model: string;
  latencyMs: number;
  message: string;
}

interface UpdateAiProvidersBody {
  provider?: unknown;
  model?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
}

const VALID_PROVIDERS: readonly AiScoringProviderId[] = [
  'openrouter-chat',
  'openrouter-systemone',
  'openai-decisions',
];

const isProviderId = (value: unknown): value is AiScoringProviderId =>
  typeof value === 'string' &&
  (VALID_PROVIDERS as readonly string[]).includes(value);

const parseEnv = (content: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
};

export function readAiProvidersStatus(envFile: string | undefined): AiProvidersStatusResponse {
  if (!envFile) {
    return {
      enabled: false,
      provider: 'openrouter-chat',
      model: DEFAULT_CHAT_MODEL,
      baseUrl: DEFAULT_CHAT_BASE_URL,
      configured: false,
      message: 'AI provider file management is only enabled in local self-hosted mode.',
    };
  }
  if (!existsSync(envFile)) {
    return {
      enabled: true,
      provider: 'openrouter-chat',
      model: DEFAULT_CHAT_MODEL,
      baseUrl: DEFAULT_CHAT_BASE_URL,
      configured: false,
    };
  }
  const env = parseEnv(readFileSync(envFile, 'utf8'));
  const rawProvider = env.AI_SCORING_PROVIDER;
  const provider: AiScoringProviderId = isProviderId(rawProvider)
    ? rawProvider
    : env.OPENAI_API_KEY && !env.OPENROUTER_API_KEY
      ? 'openai-decisions'
      : 'openrouter-chat';
  const model =
    provider === 'openrouter-chat'
      ? env.AI_SCORING_MODEL || DEFAULT_CHAT_MODEL
      : provider === 'openai-decisions'
        ? 'gpt-6-luna'
        : 'typesafe/jev-1.13';
  const baseUrl = env.AI_SCORING_BASE_URL || DEFAULT_CHAT_BASE_URL;
  const configured =
    provider === 'openai-decisions'
      ? Boolean(env.OPENAI_API_KEY)
      : Boolean(env.OPENROUTER_API_KEY);
  return { enabled: true, provider, model, baseUrl, configured };
}

@Controller('settings/ai-providers')
export class AiProvidersController {
  @Get()
  getStatus(): AiProvidersStatusResponse {
    return readAiProvidersStatus(process.env.AI_PROVIDERS_ENV_FILE?.trim());
  }

  @Put()
  update(@Body() body: UpdateAiProvidersBody): AiProvidersStatusResponse {
    const envFile = process.env.AI_PROVIDERS_ENV_FILE?.trim();
    if (!envFile) {
      throw new ForbiddenException(
        'AI provider key management is only enabled in local self-hosted mode.',
      );
    }
    const provider = body?.provider;
    if (!isProviderId(provider)) {
      throw new BadRequestException(
        'provider must be openrouter-chat, openrouter-systemone, or openai-decisions.',
      );
    }
    const existing = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
    const keyName = provider === 'openai-decisions' ? 'OPENAI_API_KEY' : 'OPENROUTER_API_KEY';
    const rawKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    const apiKey = rawKey || existing[keyName] || '';
    if (!/^\S{8,512}$/.test(apiKey)) {
      throw new BadRequestException(
        'API key must be 8-512 characters without whitespace.',
      );
    }
    const rawModel = typeof body?.model === 'string' ? body.model.trim() : '';
    const model =
      provider === 'openrouter-chat'
        ? rawModel || existing.AI_SCORING_MODEL || DEFAULT_CHAT_MODEL
        : provider === 'openai-decisions'
          ? 'gpt-6-luna'
          : 'typesafe/jev-1.13';
    if (!/^[a-zA-Z0-9._:/-]{2,200}$/.test(model)) {
      throw new BadRequestException('Invalid model identifier.');
    }
    const rawBaseUrl = typeof body?.baseUrl === 'string' ? body.baseUrl.trim() : '';
    const baseUrl = rawBaseUrl || existing.AI_SCORING_BASE_URL || DEFAULT_CHAT_BASE_URL;
    if (!/^https?:\/\/\S{3,300}$/.test(baseUrl)) {
      throw new BadRequestException('Base URL must start with http:// or https://.');
    }

    const lines = [
      `AI_SCORING_PROVIDER=${provider}`,
      `AI_SCORING_MODEL=${model}`,
      `AI_SCORING_BASE_URL=${baseUrl}`,
      `${keyName}=${apiKey}`,
    ];
    // Overwrite in place so single-file bind mounts in Docker Compose stay valid.
    writeFileSync(envFile, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
    return {
      enabled: true,
      provider,
      model,
      baseUrl,
      configured: true,
      message: `Saved (${provider} / ${model}). Applied live without restarting containers.`,
    };
  }

  @Post('test')
  async test(@Body() body?: UpdateAiProvidersBody): Promise<AiProvidersTestResponse> {
    const envFile = process.env.AI_PROVIDERS_ENV_FILE?.trim();
    if (!envFile) {
      throw new ForbiddenException(
        'AI provider testing is only enabled in local self-hosted mode.',
      );
    }
    const existing = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
    const status = readAiProvidersStatus(envFile);
    const provider: AiScoringProviderId = isProviderId(body?.provider) ? body.provider : status.provider;
    const keyName = provider === 'openai-decisions' ? 'OPENAI_API_KEY' : 'OPENROUTER_API_KEY';
    const rawKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    const apiKey = rawKey || existing[keyName] || '';
    const model =
      provider === 'openrouter-chat'
        ? (typeof body?.model === 'string' && body.model.trim()) || status.model
        : provider === 'openai-decisions'
          ? 'gpt-6-luna'
          : 'typesafe/jev-1.13';
    const baseUrl =
      (typeof body?.baseUrl === 'string' && body.baseUrl.trim()) || status.baseUrl;

    if (!apiKey) {
      return { ok: false, provider, model, latencyMs: 0, message: 'No API key configured.' };
    }
    if (!/^https?:\/\/\S{3,300}$/.test(baseUrl)) {
      return { ok: false, provider, model, latencyMs: 0, message: 'Invalid base URL.' };
    }

    const started = Date.now();
    try {
      const response =
        provider === 'openrouter-chat'
          ? await fetch(baseUrl, {
              method: 'POST',
              signal: AbortSignal.timeout(20_000),
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model,
                max_tokens: 16,
                temperature: 0,
                messages: [{ role: 'user', content: 'Reply with OK.' }],
              }),
            })
          : await fetch(
              provider === 'openai-decisions'
                ? 'https://api.openai.com/v1/models'
                : 'https://openrouter.ai/api/v1/models',
              {
                method: 'GET',
                signal: AbortSignal.timeout(15_000),
                headers: { Authorization: `Bearer ${apiKey}` },
              },
            );
      const latencyMs = Date.now() - started;
      const text = await response.text();
      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
          const errMsg =
            typeof parsed.error === 'string'
              ? parsed.error
              : parsed.error?.message || parsed.message;
          if (errMsg) detail = `${detail}: ${errMsg.slice(0, 180)}`;
        } catch {
          if (text.trim()) detail = `${detail}: ${text.trim().slice(0, 120)}`;
        }
        return {
          ok: false,
          provider,
          model,
          latencyMs,
          message: `Test failed (${detail}).`,
        };
      }
      if (provider === 'openrouter-chat') {
        let reply = '';
        try {
          const parsed = JSON.parse(text) as {
            choices?: Array<{ message?: { content?: string; reasoning?: string } }>;
          };
          const msg = parsed.choices?.[0]?.message;
          reply = (msg?.content || msg?.reasoning || '').trim().slice(0, 60);
        } catch {
          reply = '';
        }
        return {
          ok: true,
          provider,
          model,
          latencyMs,
          message: `OK (${latencyMs} ms)${reply ? ` — "${reply}"` : ''}.`,
        };
      }
      return {
        ok: true,
        provider,
        model,
        latencyMs,
        message: `Auth OK (${latencyMs} ms).`,
      };
    } catch (error) {
      const latencyMs = Date.now() - started;
      const reason = error instanceof Error ? error.message.slice(0, 140) : 'request failed';
      return {
        ok: false,
        provider,
        model,
        latencyMs,
        message: `Connection failed (${latencyMs} ms): ${reason}`,
      };
    }
  }
}
