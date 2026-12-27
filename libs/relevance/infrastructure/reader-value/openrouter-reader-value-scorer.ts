import type { Clock } from '@social-monitor/shared-kernel';
import { existsSync, readFileSync } from 'node:fs';
import type { ReaderValueAccounting, ReaderValuePreparedInput, ReaderValueScorer, ReaderValueScoringOutcome } from '../../application/contracts/reader-value-assessment-store';
import { normalizeReaderValuePersistedCostUsd } from
  '../../application/contracts/reader-value-persisted-cost';
import { validateReaderValueAnswers, readerValueLabels, type ReaderValueCriterion } from '../../domain/reader-value/reader-value-assessment';
import type { ReaderValueFailure, ReaderValueFailureCode } from '../../domain/reader-value/reader-value-failure';
import { readerValueQuestions } from '../../domain/reader-value/reader-value-rubric';
import { readerValueHttpFailure } from './reader-value-http-failure';
import { READER_VALUE_MODEL, READER_VALUE_MODEL_CONFIG, READER_VALUE_RESOLVED_MODEL,
  READER_VALUE_RUBRIC_SHA256, READER_VALUE_INPUT_VERSION } from './reader-value-input-builder';
import { sha256 } from './reader-value-source-snapshot';

const DEFAULT_CHAT_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const DEFAULT_CHAT_BASE_URL = 'https://openrouter.ai/api/v1/chat/completions';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647 ? value : null;
const cost = (value: unknown): number | null => typeof value === 'number'
  ? normalizeReaderValuePersistedCostUsd(value) : null;
const failure = (code: ReaderValueFailureCode, retryable = false): ReaderValueScoringOutcome =>
  ({ ok: false, failure: { code, retryable, pauseDispatch: !retryable, usageUnknown: true } });

interface LiveScoringConfig {
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
}

function readLiveConfig(fallbackKey: string): LiveScoringConfig {
  const envFile = process.env.AI_PROVIDERS_ENV_FILE?.trim();
  const env: Record<string, string> = {};
  if (envFile && existsSync(envFile)) {
    for (const rawLine of readFileSync(envFile, 'utf8').split(/\r?\n/u)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq > 0) env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  }
  const provider = env.AI_SCORING_PROVIDER || process.env.AI_SCORING_PROVIDER || 'openrouter-systemone';
  const model = env.AI_SCORING_MODEL || process.env.AI_SCORING_MODEL || DEFAULT_CHAT_MODEL;
  const baseUrl = env.AI_SCORING_BASE_URL || process.env.AI_SCORING_BASE_URL || DEFAULT_CHAT_BASE_URL;
  const apiKey = (provider === 'openai-decisions' ? env.OPENAI_API_KEY : env.OPENROUTER_API_KEY) || fallbackKey;
  return { provider, model, baseUrl, apiKey: apiKey.trim() };
}

function normalizeChatAnswers(raw: unknown): Record<string, unknown> | null {
  if (!record(raw)) return null;
  const root = record(raw.answers) ? raw.answers : raw;
  const out: Record<string, unknown> = {};
  for (const criterion of Object.keys(readerValueLabels) as ReaderValueCriterion[]) {
    const labels: readonly string[] = readerValueLabels[criterion];
    const entry = root[criterion];
    const choice = typeof entry === 'string' ? entry : record(entry) && typeof entry.choice === 'string' ? entry.choice : null;
    if (!choice || !labels.includes(choice)) return null;
    const rawProbs = record(entry) && record(entry.probabilities) ? entry.probabilities : null;
    const probs: Record<string, number> = {};
    let sum = 0;
    if (rawProbs && labels.every((l) => typeof rawProbs[l] === 'number' && Number.isFinite(rawProbs[l] as number) && (rawProbs[l] as number) >= 0)) {
      for (const l of labels) {
        const val = rawProbs[l] as number;
        probs[l] = val;
        sum += val;
      }
    }
    if (sum > 0) {
      for (const l of labels) probs[l] = Number(((probs[l] ?? 0) / sum).toFixed(6));
      const total = labels.reduce((s, l) => s + (probs[l] ?? 0), 0);
      const diff = Number((1 - total).toFixed(6));
      probs[choice] = Math.max(0, Math.min(1, Number(((probs[choice] ?? 0) + diff).toFixed(6))));
    } else {
      for (const l of labels) probs[l] = l === choice ? 1 : 0;
    }
    const chosenProb = probs[choice] ?? 1;
    const rawConf = record(entry) && typeof entry.confidence === 'number' && Number.isFinite(entry.confidence) ? entry.confidence : chosenProb;
    const confidence = Math.max(0, Math.min(1, rawConf));
    out[criterion] = { choice, probabilities: probs, confidence };
  }
  return out;
}

/** One bounded attempt, no SDK retry, no raw provider diagnostics. Supports live config reload. */
export class OpenRouterReaderValueScorer implements ReaderValueScorer {
  constructor(private readonly apiKey: string, private readonly clock: Clock,
    private readonly transport: typeof fetch = fetch) {}

  async score(input: ReaderValuePreparedInput): Promise<ReaderValueScoringOutcome> {
    if (input.terminalFailure) return { ok: false, failure: { code: input.terminalFailure,
      retryable: false, pauseDispatch: false, usageUnknown: false } };
    const live = readLiveConfig(this.apiKey);
    if (!live.apiKey || input.requestedModel !== READER_VALUE_MODEL
      || input.modelConfigVersion !== READER_VALUE_MODEL_CONFIG || input.rubricSha256 !== READER_VALUE_RUBRIC_SHA256
      || input.inputBuilderVersion !== READER_VALUE_INPUT_VERSION || sha256(input.requestBody) !== input.requestSha256
      || Buffer.byteLength(input.requestBody) > 56_000) return failure('configuration_invalid');
    if (live.provider === 'openrouter-chat') {
      return this.scoreChat(input, live);
    }
    const started = this.clock.now().getTime();
    const signal = AbortSignal.timeout(30_000);
    let httpFailure: ReaderValueFailure | null = null;
    try {
      const response = await this.transport('https://openrouter.ai/api/v1/systemone', {
        method: 'POST', redirect: 'error', signal,
        headers: { Authorization: `Bearer ${live.apiKey}`, 'Content-Type': 'application/json' }, body: input.requestBody,
      });
      httpFailure = response.ok ? null
        : readerValueHttpFailure(response.status, response.headers.get('retry-after'), this.clock.now());
      const malformed = (code: ReaderValueFailureCode): ReaderValueScoringOutcome =>
        httpFailure ? { ok: false, failure: httpFailure } : failure(code);
      const reader = response.body?.getReader();
      if (!reader) return malformed('schema_invalid');
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 256 * 1024) { await reader.cancel(); return malformed('response_too_large'); }
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      let payload: unknown;
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return malformed('schema_invalid'); }
      if (!record(payload)) return malformed('schema_invalid');
      const usage = record(payload.usage) ? payload.usage : {};
      const inputTokens = count(usage.input_tokens);
      const outputTokens = count(usage.output_tokens);
      const costUsd = cost(usage.cost);
      const accounting: ReaderValueAccounting = {
        requestId: typeof payload.id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/u.test(payload.id) ? payload.id : null,
        latencyMs: Math.max(0, this.clock.now().getTime() - started), inputTokens, outputTokens, costUsd,
        usageUnknown: inputTokens === null || outputTokens === null || costUsd === null,
      };
      if (httpFailure) return { ok: false, failure: { ...httpFailure, usageUnknown: accounting.usageUnknown }, execution: accounting };
      const rejected = (code: ReaderValueFailureCode): ReaderValueScoringOutcome => ({ ok: false,
        failure: { code, retryable: false, pauseDispatch: true, usageUnknown: accounting.usageUnknown }, execution: accounting });
      if (payload.model !== READER_VALUE_RESOLVED_MODEL) return rejected('model_version_changed');
      if (payload.provider !== 'TypeSafe') return rejected('provider_changed');
      if (!record(payload.answers) || Object.values(payload.answers).some((answer) => !record(answer) || answer.type !== 'choice')) {
        return rejected('schema_invalid');
      }
      const answers = validateReaderValueAnswers(payload.answers);
      if (!answers.ok) return rejected('schema_invalid');
      return { ok: true, answers: answers.value, execution: { ...accounting,
        resolvedModel: READER_VALUE_RESOLVED_MODEL, provider: 'TypeSafe',
      } };
    } catch {
      if (httpFailure) return { ok: false, failure: httpFailure };
      return failure(signal.aborted ? 'timeout' : 'transport', true);
    }
  }

  private async scoreChat(input: ReaderValuePreparedInput, live: LiveScoringConfig): Promise<ReaderValueScoringOutcome> {
    const started = this.clock.now().getTime();
    const signal = AbortSignal.timeout(45_000);
    let httpFailure: ReaderValueFailure | null = null;
    try {
      const systemPrompt = [
        'Classify the post according to the rubric below.',
        'Return ONLY a JSON object with keys: usefulness, relevance, context_sufficiency, evidence_basis.',
        'Each key maps to {"choice":"<one allowed label>","confidence":0.0..1.0}.',
        `Rubric: ${JSON.stringify(readerValueQuestions)}`,
      ].join('\n');
      const userPrompt = JSON.stringify({
        title: input.snapshot.title,
        source_text: input.snapshot.body.slice(0, input.snapshot.sentBodyLength ?? 2000),
      });
      const response = await this.transport(live.baseUrl, {
        method: 'POST', redirect: 'error', signal,
        headers: { Authorization: `Bearer ${live.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: live.model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      httpFailure = response.ok ? null
        : readerValueHttpFailure(response.status, response.headers.get('retry-after'), this.clock.now());
      const payload: unknown = await response.json().catch(() => null);
      if (httpFailure) return { ok: false, failure: httpFailure };
      if (!record(payload)) return failure('schema_invalid', true);
      const usage = record(payload.usage) ? payload.usage : {};
      const inputTokens = count(usage.prompt_tokens);
      const outputTokens = count(usage.completion_tokens);
      const accounting: ReaderValueAccounting = {
        requestId: typeof payload.id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/u.test(payload.id) ? payload.id : null,
        latencyMs: Math.max(0, this.clock.now().getTime() - started),
        inputTokens, outputTokens, costUsd: 0,
        usageUnknown: inputTokens === null || outputTokens === null,
      };
      const choices = Array.isArray(payload.choices) ? payload.choices : [];
      const message = record(choices[0]) && record(choices[0].message) ? choices[0].message : null;
      const text = message && typeof message.content === 'string' ? message.content.trim() : '';
      const jsonText = text.replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '');
      let parsed: unknown;
      try { parsed = JSON.parse(jsonText); } catch { return failure('schema_invalid', true); }
      const normalized = normalizeChatAnswers(parsed);
      if (!normalized) return failure('schema_invalid', true);
      const answers = validateReaderValueAnswers(normalized);
      if (!answers.ok) return failure('schema_invalid', true);
      return {
        ok: true,
        answers: answers.value,
        execution: { ...accounting, resolvedModel: live.model, provider: 'openrouter-chat' },
      };
    } catch {
      if (httpFailure) return { ok: false, failure: httpFailure };
      return failure(signal.aborted ? 'timeout' : 'transport', true);
    }
  }
}
