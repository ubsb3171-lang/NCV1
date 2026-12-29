import type { ChatMessage } from '$lib/types';

export function getCombinedUserText(message: ChatMessage): string {
  if (message.type !== 'user') return message.text;

  const typedText = message.text.trim();
  const pastedText = (message.pastes ?? []).join('\n').trim();
  return [typedText, pastedText].filter(Boolean).join('\n\n');
}

export function combineUserText(typedText: string, pastes: readonly string[]): string {
  return getCombinedUserText({ type: 'user', text: typedText, pastes: [...pastes] });
}
