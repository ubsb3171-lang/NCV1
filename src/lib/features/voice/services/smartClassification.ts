export type SmartDecision = 'ANSWER' | 'STORE' | 'IGNORE';
export type ClassificationAction = SmartDecision;
export type ClassificationMode = 'idle' | 'speaking';

export interface SmartClassification {
  decision: SmartDecision;
  confidence: number;
  reason: string;
  transcript: string;
}

export interface ClassificationResolution {
  action: ClassificationAction;
  decision: SmartDecision | null;
  confidence?: number;
  reason: string;
  transcript: string;
  usedFallback: boolean;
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
    if (decision !== 'ANSWER' && decision !== 'STORE' && decision !== 'IGNORE') return null;
    if (
      typeof parsed.confidence !== 'number' ||
      !Number.isFinite(parsed.confidence) ||
      parsed.confidence < 0 ||
      parsed.confidence > 1
    ) {
      return null;
    }
    if (typeof parsed.reason !== 'string') return null;
    const transcript =
      fallbackTranscript !== undefined
        ? fallbackTranscript.trim()
        : typeof parsed.transcript === 'string'
          ? parsed.transcript.trim()
          : undefined;
    if (transcript === undefined) return null;
    return {
      decision,
      confidence: parsed.confidence,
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

export function resolveClassification(
  buffer: string,
  transcript: string,
  mode: ClassificationMode,
  errorReason?: string,
  threshold = SMART_CONFIDENCE_THRESHOLD,
): ClassificationResolution {
  const parsed = parseSmartClassification(buffer, transcript);
  if (errorReason || !parsed) {
    return {
      action: mode === 'idle' ? 'ANSWER' : 'STORE',
      decision: null,
      reason: errorReason || 'Classifier returned malformed output.',
      transcript: transcript.trim(),
      usedFallback: true,
    };
  }

  const confident = parsed.confidence >= threshold;
  if (mode === 'idle') {
    if (parsed.decision === 'ANSWER') {
      return { ...parsed, action: 'ANSWER', usedFallback: false };
    }
    if (!confident) {
      return {
        ...parsed,
        action: 'ANSWER',
        reason: `Low-confidence ${parsed.decision} (${Math.round(parsed.confidence * 100)}%); fail open: ${parsed.reason}`,
        usedFallback: true,
      };
    }
    return { ...parsed, action: parsed.decision, usedFallback: false };
  }

  if (confident && parsed.decision !== 'STORE') {
    return { ...parsed, action: parsed.decision, usedFallback: false };
  }
  if (confident && parsed.decision === 'STORE') {
    return { ...parsed, action: 'STORE', usedFallback: false };
  }
  return {
    ...parsed,
    action: 'STORE',
    reason: `Uncertain ${parsed.decision} (${Math.round(parsed.confidence * 100)}%); preserve transcript: ${parsed.reason}`,
    usedFallback: true,
  };
}
