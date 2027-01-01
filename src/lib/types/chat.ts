// src/lib/types/chat.ts

export interface ChatMessageSnapshot {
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

export interface ChatTurnVersion {
  user: Pick<ChatMessageSnapshot, 'text' | 'pastes' | 'timestamp'>;
  assistant: ChatMessageSnapshot;
}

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
  turnVersions?: ChatTurnVersion[];
  selectedTurnVersion?: number;
}

export interface ChatConfig {
  apiEndpoint?: string;
  initialMessages?: ChatMessage[];
}
