export type DecisionTag = 'ignore' | 'answer';

export function parseDecisionTag(buffer: string): DecisionTag | null {
  const text = buffer.trimStart();
  const tag = '<IGNORE>';
  if (text.length < tag.length) {
    return tag.startsWith(text) ? null : 'answer';
  }
  return text.slice(0, tag.length) === tag ? 'ignore' : 'answer';
}
