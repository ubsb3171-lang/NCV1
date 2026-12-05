// src/lib/features/chat/stores/chatStore.svelte.ts
import type { ChatMessage } from '$lib/types';
import { chatService } from '$lib/features/chat/services/chatService';

class ChatStore {
  // Core state
  messages = $state<ChatMessage[]>(chatService.getInitialMessages());
  isLoading = $state(false);
  isStreaming = $state(false);
  error = $state<string | null>(null);

  /**
   * Send a user message and stream the AI response.
   * Each chunk updates the last assistant message reactively.
   */
  async sendMessage(userInput: string) {
    if (!userInput.trim() || this.isLoading) return;

    // Add user message
    this.messages = [...this.messages, { type: 'user', text: userInput, timestamp: Date.now() }];
    this.isLoading = true;
    this.isStreaming = true;
    this.error = null;

    // Create a placeholder streaming message
    this.messages = [...this.messages, { type: 'assistant', text: '', timestamp: Date.now() }];

    try {
      await chatService.sendMessageStream(userInput, (chunk: string) => {
        this.appendStreamChunk(chunk);
      });
    } catch (err) {
      const errorText = err instanceof Error ? err.message : 'Unknown error';
      this.error = errorText;
      // Replace the empty placeholder with an error
      this.messages = [
        ...this.messages.slice(0, -1),
        { type: 'system', text: `[ERROR]: ${errorText}`, timestamp: Date.now() },
      ];
    } finally {
      this.isLoading = false;
      this.isStreaming = false;
    }
  }

  /**
   * Clear all messages and reset to initial state.
   */
  reset() {
    this.messages = chatService.getInitialMessages();
    this.isLoading = false;
    this.isStreaming = false;
    this.error = null;
  }

  addSystemMessage(text: string) {
    this.messages = [...this.messages, { type: 'system', text, timestamp: Date.now() }];
  }

  /**
   * Append a chunk to the last message (for streaming).
   * If the last message is not from the assistant, a new one is created.
   */
  appendStreamChunk(chunk: string) {
    const last = this.messages[this.messages.length - 1];
    if (last && last.type === 'assistant') {
      // Append to existing assistant message
      this.messages = [...this.messages.slice(0, -1), { ...last, text: last.text + chunk }];
    } else {
      // Create new assistant message
      this.messages = [...this.messages, { type: 'assistant', text: chunk, timestamp: Date.now() }];
    }
  }
}

export const chatState = new ChatStore();
