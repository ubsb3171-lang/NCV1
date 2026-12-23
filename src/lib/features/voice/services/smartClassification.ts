export type SmartDecision = 'ANSWER' | 'IGNORE';

export interface SmartClassification {
  decision: SmartDecision;
  confidence: number;
  reason: string;
  transcript: string;
}

export interface ResolvedSmartClassification extends SmartClassification {
  confident: boolean;
  effectiveDecision: SmartDecision;
}

export const SMART_CONFIDENCE_THRESHOLD = 0.65;

export function parseSmartClassification(
  buffer: string,
  fallbackTranscript?: string,
): SmartClassification | null {
  const text = buffer.trim();
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as {
      decision?: unknown;
      confidence?: unknown;
      reason?: unknown;
      transcript?: unknown;
    };
    const decision =
      typeof parsed.decision === 'string' ? parsed.decision.trim().toUpperCase() : '';
    if (decision !== 'ANSWER' && decision !== 'IGNORE') return null;
    if (typeof parsed.confidence !== 'number' || !Number.isFinite(parsed.confidence)) return null;
    if (typeof parsed.reason !== 'string') return null;
    const transcript =
      typeof parsed.transcript === 'string' ? parsed.transcript.trim() : fallbackTranscript?.trim();
    if (transcript === undefined) return null;
    return {
      decision,
      confidence: Math.min(1, Math.max(0, parsed.confidence)),
      reason: parsed.reason.trim(),
      transcript,
    };
  } catch {
    return null;
  }
}

export function isConfidentSmartClassification(
  classification: SmartClassification,
  threshold = SMART_CONFIDENCE_THRESHOLD,
): boolean {
  return classification.confidence >= threshold;
}

export function resolveSmartClassification(
  buffer: string,
  transcript: string,
  errorReason?: string,
  threshold = SMART_CONFIDENCE_THRESHOLD,
): ResolvedSmartClassification {
  const parsed = parseSmartClassification(buffer, transcript);
  if (!parsed) {
    return {
      decision: 'IGNORE',
      confidence: 0,
      reason: errorReason || 'Classifier returned malformed output; safe ignore.',
      transcript: transcript.trim(),
      confident: false,
      effectiveDecision: 'IGNORE',
    };
  }
  const confident = isConfidentSmartClassification(parsed, threshold);
  if (parsed.decision === 'ANSWER' && !confident) {
    return {
      ...parsed,
      confident: false,
      effectiveDecision: 'IGNORE',
      reason: `Low confidence (${Math.round(parsed.confidence * 100)}%); safe ignore: ${parsed.reason}`,
    };
  }
  return {
    ...parsed,
    confident,
    effectiveDecision: parsed.decision,
  };
}
