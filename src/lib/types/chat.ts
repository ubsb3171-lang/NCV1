// src/lib/types/chat.ts

export interface ChatMessage {
  type: 'system' | 'assistant' | 'user';
  text: string;
  timestamp?: number;
}

export interface ChatConfig {
  apiEndpoint?: string;
  initialMessages?: ChatMessage[];
}
