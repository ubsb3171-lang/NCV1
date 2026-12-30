// src/lib/types/chat.ts

export interface ChatMessage {
  type: 'system' | 'assistant' | 'user';
  text: string;
  pastes?: string[];
  timestamp?: number;
  status?: 'stopped' | 'error';
  notice?: string;
  errorDetails?: string;
  requiresSettings?: boolean;
  thinkingStartedAt?: number;
  thinkingDurationMs?: number;
  thinkingSummary?: string;
}

export interface ChatConfig {
  apiEndpoint?: string;
  initialMessages?: ChatMessage[];
}
