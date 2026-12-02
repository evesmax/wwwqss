import { sql } from "drizzle-orm";
import { db } from "./db";

// Registro de consumo de Gemini por llamada. Contrato: qss-platform docs/consumo-ia-contrato.md (ADR 0013).
// Nunca guarda texto de prompts ni de respuestas ni datos personales: solo contadores.
export const AI_USAGE_PRODUCT = "wwwqss";

/** DDL idempotente (mismo criterio que serviceDesk/migrate.ts: no se usa drizzle-kit push). */
export async function ensureAiUsageSchema(): Promise<void> {
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS ai_usage (
    id bigserial PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    product text NOT NULL,
    tenant_id text,
    feature text NOT NULL,
    model text NOT NULL,
    tokens_in integer NOT NULL DEFAULT 0,
    tokens_out integer NOT NULL DEFAULT 0,
    tokens_thinking integer NOT NULL DEFAULT 0,
    ok boolean NOT NULL,
    latency_ms integer NOT NULL DEFAULT 0)`));
  await db.execute(sql.raw(`CREATE INDEX IF NOT EXISTS ai_usage_created_at_idx ON ai_usage(created_at)`));
}

export interface UsageLike {
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } | null;
  modelVersion?: string | null;
}

export function extractUsage(response: UsageLike | null | undefined) {
  const u = response?.usageMetadata;
  return {
    tokensIn: Number(u?.promptTokenCount) || 0,
    tokensOut: Number(u?.candidatesTokenCount) || 0,
    tokensThinking: Number(u?.thoughtsTokenCount) || 0,
  };
}

export interface AiUsageRecord {
  feature: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
  tokensThinking?: number;
  ok: boolean;
  latencyMs: number;
}

/** Inserta sin bloquear ni lanzar: un fallo del registro nunca afecta la respuesta al usuario. */
export function recordAiUsage(rec: AiUsageRecord): void {
  const warn = () => console.warn("[ai-usage] no se pudo registrar el consumo de IA");
  try {
    Promise.resolve(
      db.execute(sql`INSERT INTO ai_usage (product, feature, model, tokens_in, tokens_out, tokens_thinking, ok, latency_ms)
        VALUES (${AI_USAGE_PRODUCT}, ${rec.feature}, ${rec.model}, ${rec.tokensIn ?? 0}, ${rec.tokensOut ?? 0},
                ${rec.tokensThinking ?? 0}, ${rec.ok}, ${Math.max(0, Math.round(rec.latencyMs))})`),
    ).catch(warn);
  } catch {
    warn();
  }
}

interface GenAiLike {
  models: {
    generateContent(params: any): Promise<any>;
    generateContentStream(params: any): Promise<AsyncIterable<any>>;
  };
}

/** ai.models.generateContent con registro de consumo (éxito y fallo); devuelve y lanza igual que el original. */
export async function generateContentTracked(ai: GenAiLike, params: { model: string } & Record<string, any>, feature: string) {
  const start = Date.now();
  try {
    const response = await ai.models.generateContent(params);
    recordAiUsage({ feature, model: response.modelVersion || params.model, ...extractUsage(response), ok: true, latencyMs: Date.now() - start });
    return response;
  } catch (err) {
    recordAiUsage({ feature, model: params.model, ok: false, latencyMs: Date.now() - start });
    throw err;
  }
}

/** ai.models.generateContentStream con registro: los tokens vienen en el último fragmento que trae usageMetadata. */
export async function generateContentStreamTracked(ai: GenAiLike, params: { model: string } & Record<string, any>, feature: string): Promise<AsyncIterable<any>> {
  const start = Date.now();
  let stream: AsyncIterable<any>;
  try {
    stream = await ai.models.generateContentStream(params);
  } catch (err) {
    recordAiUsage({ feature, model: params.model, ok: false, latencyMs: Date.now() - start });
    throw err;
  }
  return (async function* () {
    let last: UsageLike | undefined;
    let model = params.model;
    let ok = false;
    try {
      for await (const chunk of stream) {
        if (chunk?.usageMetadata) last = chunk;
        if (chunk?.modelVersion) model = chunk.modelVersion;
        yield chunk;
      }
      ok = true;
    } finally {
      recordAiUsage({ feature, model, ...extractUsage(last), ok, latencyMs: Date.now() - start });
    }
  })();
}
