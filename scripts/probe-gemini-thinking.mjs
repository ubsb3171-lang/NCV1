import { readFile } from 'node:fs/promises';
import { GoogleGenAI } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('GEMINI_API_KEY is not set in the environment.');
  process.exit(1);
}

const modelSource = await readFile(
  new URL('../src/lib/features/chat/services/geminiModels.ts', import.meta.url),
  'utf8',
);
const modelList = modelSource.match(
  /export\s+const\s+GEMINI_MODELS\s*=\s*\[([\s\S]*?)\]\s*as\s+const/,
);
if (!modelList) {
  throw new Error('Could not read GEMINI_MODELS from geminiModels.ts.');
}

const models = Array.from(modelList[1].matchAll(/['"]([^'"]+)['"]/g), (match) => match[1]);
if (models.length === 0) {
  throw new Error('GEMINI_MODELS contains no model names.');
}

const ai = new GoogleGenAI({ apiKey });
const levels = [undefined, 'low'];
const prompt = 'What is 17 times 19? Think through it and answer with the number only.';
const results = [];

for (const model of models) {
  for (const thinkingLevel of levels) {
    const startedAt = performance.now();
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          thinkingConfig: {
            includeThoughts: true,
            ...(thinkingLevel ? { thinkingLevel } : {}),
          },
        },
      });
      const parts = response.candidates?.[0]?.content?.parts ?? [];
      const thoughtPartCount = parts.filter((part) => part.thought === true).length;
      results.push({
        model,
        thinkingLevel: thinkingLevel ?? 'default',
        status: 'ok',
        latencyMs: Math.round(performance.now() - startedAt),
        returnedThoughtParts: thoughtPartCount > 0,
        thoughtPartCount,
        thoughtTokens: response.usageMetadata?.thoughtsTokenCount ?? null,
      });
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : null;
      results.push({
        model,
        thinkingLevel: thinkingLevel ?? 'default',
        status: 'error',
        latencyMs: Math.round(performance.now() - startedAt),
        errorName: error instanceof Error ? error.name : 'UnknownError',
        httpStatus: status,
      });
    }
  }
}

console.log(JSON.stringify({ results }, null, 2));
