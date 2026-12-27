import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Put,
} from '@nestjs/common';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export type AiScoringProviderId = 'openrouter-systemone' | 'openai-decisions';

export interface AiProvidersStatusResponse {
  enabled: boolean;
  provider: AiScoringProviderId;
  configured: boolean;
  message?: string;
}

interface UpdateAiProvidersBody {
  provider?: unknown;
  apiKey?: unknown;
}

const PROVIDER_ENV_KEY: Record<AiScoringProviderId, string> = {
  'openrouter-systemone': 'OPENROUTER_API_KEY',
  'openai-decisions': 'OPENAI_API_KEY',
};

const isProviderId = (value: unknown): value is AiScoringProviderId =>
  value === 'openrouter-systemone' || value === 'openai-decisions';

export function readAiProvidersStatus(envFile: string | undefined): AiProvidersStatusResponse {
  if (!envFile) {
    return {
      enabled: false,
      provider: 'openrouter-systemone',
      configured: false,
      message: 'AI provider file management is only enabled in local self-hosted mode.',
    };
  }
  if (!existsSync(envFile)) {
    return { enabled: true, provider: 'openrouter-systemone', configured: false };
  }
  const content = readFileSync(envFile, 'utf8');
  const openRouter = /^OPENROUTER_API_KEY=(.+)$/m.exec(content)?.[1]?.trim() ?? '';
  const openAi = /^OPENAI_API_KEY=(.+)$/m.exec(content)?.[1]?.trim() ?? '';
  if (openAi && !openRouter) {
    return { enabled: true, provider: 'openai-decisions', configured: true };
  }
  return {
    enabled: true,
    provider: 'openrouter-systemone',
    configured: openRouter.length > 0,
  };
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
        'provider must be openrouter-systemone or openai-decisions.',
      );
    }
    const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    if (!/^\S{8,512}$/.test(apiKey)) {
      throw new BadRequestException(
        'API key must be 8-512 characters without whitespace.',
      );
    }
    // Overwrite in place so single-file bind mounts in Docker Compose stay valid.
    writeFileSync(envFile, `${PROVIDER_ENV_KEY[provider]}=${apiKey}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    return {
      enabled: true,
      provider,
      configured: true,
      message: 'Saved. Restart Social Monitor (./start.sh --no-open) to apply to workers.',
    };
  }
}
