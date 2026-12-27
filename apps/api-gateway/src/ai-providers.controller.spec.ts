import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AiProvidersController } from './ai-providers.controller';

describe('AiProvidersController', () => {
  const originalEnv = process.env.AI_PROVIDERS_ENV_FILE;
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sm-ai-providers-'));
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.AI_PROVIDERS_ENV_FILE;
    } else {
      process.env.AI_PROVIDERS_ENV_FILE = originalEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('reports disabled when AI_PROVIDERS_ENV_FILE is unset', () => {
    delete process.env.AI_PROVIDERS_ENV_FILE;
    const ctrl = new AiProvidersController();
    expect(ctrl.getStatus().enabled).toBe(false);
    expect(() =>
      ctrl.update({ provider: 'openrouter-systemone', apiKey: 'sk-test-123456' }),
    ).toThrow(ForbiddenException);
  });

  it('validates provider and apiKey before writing', () => {
    process.env.AI_PROVIDERS_ENV_FILE = join(dir, 'scoring.env');
    const ctrl = new AiProvidersController();
    expect(() =>
      ctrl.update({ provider: 'invalid', apiKey: 'sk-test-123456' }),
    ).toThrow(BadRequestException);
    expect(() =>
      ctrl.update({ provider: 'openrouter-systemone', apiKey: 'short' }),
    ).toThrow(BadRequestException);
    expect(() =>
      ctrl.update({ provider: 'openrouter-systemone', apiKey: 'sk test 123456' }),
    ).toThrow(BadRequestException);
  });

  it('saves OpenRouter and OpenAI keys without returning them', () => {
    const file = join(dir, 'scoring.env');
    process.env.AI_PROVIDERS_ENV_FILE = file;
    const ctrl = new AiProvidersController();

    expect(ctrl.getStatus()).toEqual({
      enabled: true,
      provider: 'openrouter-systemone',
      configured: false,
    });

    const saved = ctrl.update({
      provider: 'openai-decisions',
      apiKey: 'sk-openai-test-9999',
    });
    expect(saved.provider).toBe('openai-decisions');
    expect(saved.configured).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('sk-openai-test-9999');
    expect(readFileSync(file, 'utf8')).toBe('OPENAI_API_KEY=sk-openai-test-9999\n');
    expect(ctrl.getStatus()).toEqual({
      enabled: true,
      provider: 'openai-decisions',
      configured: true,
    });
  });
});
