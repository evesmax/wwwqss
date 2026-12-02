import { test } from "node:test";
import assert from "node:assert/strict";
import { extractUsage, generateContentStreamTracked } from "./aiUsage";

test("extractUsage lee los contadores y tolera respuestas sin usageMetadata", () => {
  assert.deepEqual(extractUsage({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 2 } }),
    { tokensIn: 10, tokensOut: 4, tokensThinking: 2 });
  assert.deepEqual(extractUsage(undefined), { tokensIn: 0, tokensOut: 0, tokensThinking: 0 });
});

test("el envoltorio de stream devuelve todos los fragmentos sin alterarlos", async () => {
  const chunks = [{ text: "a" }, { text: "b", usageMetadata: { promptTokenCount: 5 } }];
  const ai = { models: { generateContent: async () => ({}), generateContentStream: async () => (async function* () { yield* chunks; })() } };
  const got: unknown[] = [];
  for await (const c of await generateContentStreamTracked(ai, { model: "m" }, "t")) got.push(c);
  assert.deepEqual(got, chunks);
});
