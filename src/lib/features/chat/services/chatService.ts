/**
 * chatService.ts
 *
 * Thin facade over geminiService. Maintains backward compatibility
 * with components that import { chatService } directly.
 * All key storage now delegates to the OS keychain via geminiService.
 */

import type { ChatMessage, ChatConfig } from '$lib/types';
import { APP_CONFIG } from '$lib/config/config';
import { logger } from '$lib/utils/logger';
import {
  getApiKey,
  saveApiKey,
  deleteApiKey,
  testApiKey as _testApiKey,
  generateContentStream,
  type ConversationTurn,
  type StreamThinkingOptions,
} from './geminiService';

const defaultConfig: ChatConfig = {
  apiEndpoint: APP_CONFIG.mockMode ? 'mock' : '/api/chat',
  initialMessages: [],
};

class ChatService {
  private config: ChatConfig;

  constructor(config: ChatConfig = defaultConfig) {
    this.config = config;
  }

  getInitialMessages(): ChatMessage[] {
    return this.config.initialMessages || [];
  }

  /** Async: retrieves key from OS keychain */
  async getApiKey(): Promise<string> {
    return getApiKey();
  }

  /** Async: saves key to OS keychain */
  async setApiKey(apiKey: string): Promise<void> {
    await saveApiKey(apiKey);
  }

  /** Async: removes key from OS keychain */
  async clearApiKey(): Promise<void> {
    await deleteApiKey();
  }

  /** Validate key with a quick Gemini REST call; returns { valid, error? } */
  async testApiKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
    return _testApiKey(apiKey);
  }

  /**
   * Send a message with streaming support.
   * `onChunk` is called with each text chunk as it arrives.
   * Throws on error so chatStore can handle UI cleanup.
   */
  async sendMessageStream(
    userMessage: string,
    onChunk: (chunk: string) => void,
    history: ConversationTurn[] = [],
    options?: {
      systemPrompt?: string;
      signal?: AbortSignal;
      minimalThinking?: boolean;
      thinking?: StreamThinkingOptions;
      onThought?: (chunk: string) => void;
    },
  ): Promise<void> {
    if (APP_CONFIG.mockMode) {
      logger.info('Mock mode: simulating streaming response');
      return new Promise((resolve) => {
        const words = `Processing "${userMessage}"... (Mock Response)`.split(' ');
        let i = 0;
        const interval = setInterval(() => {
          if (i < words.length) {
            onChunk((i === 0 ? '' : ' ') + words[i]);
            i++;
          } else {
            clearInterval(interval);
            resolve();
          }
        }, 80);
      });
    }

    // Let errors propagate up to chatStore for proper UI handling
    // Callers without options (e.g. the Chat window) hit the exact same 4-argument call as before.
    if (
      options?.systemPrompt ||
      options?.signal ||
      options?.minimalThinking ||
      options?.thinking ||
      options?.onThought
    ) {
      await generateContentStream(
        userMessage,
        onChunk,
        options.systemPrompt,
        history,
        options.signal,
        options.minimalThinking || options.thinking
          ? {
              ...(options.minimalThinking ? { minimalThinking: true } : {}),
              ...(options.thinking ? { thinking: options.thinking } : {}),
              ...(options.onThought ? { onThought: options.onThought } : {}),
            }
          : undefined,
      );
      return;
    }
    await generateContentStream(userMessage, onChunk, undefined, history);
  }

  updateConfig(config: Partial<ChatConfig>) {
    this.config = { ...this.config, ...config };
  }
}

export const chatService = new ChatService();
export { ChatService };
