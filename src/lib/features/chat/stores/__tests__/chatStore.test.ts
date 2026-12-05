/**
 * Unit tests for ChatStore (chatStore.svelte.ts)
 *
 * These tests verify the reactive chat state management logic:
 * - Adding user messages
 * - Loading/streaming state transitions
 * - Stream chunk appending
 * - Error handling
 * - State reset
 *
 * The chatService is mocked to avoid real Gemini API calls.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock chatService before importing the store
vi.mock('$lib/features/chat/services/chatService', () => {
  return {
    chatService: {
      getInitialMessages: vi.fn(() => []),
      sendMessageStream: vi.fn(),
      getApiKey: vi.fn(() => Promise.resolve('')),
      setApiKey: vi.fn(),
      clearApiKey: vi.fn(),
      testApiKey: vi.fn(),
      updateConfig: vi.fn(),
    },
    ChatService: vi.fn(),
  };
});

// Import after mocks are set up
import { chatState } from '$lib/features/chat/stores/chatStore.svelte';
import { chatService } from '$lib/features/chat/services/chatService';

describe('ChatStore', () => {
  beforeEach(() => {
    // Reset store to clean state before each test
    chatState.reset();
    vi.clearAllMocks();
  });

  describe('sendMessage', () => {
    it('should add a user message and set isLoading to true', async () => {
      // Arrange: mock the streaming call to resolve immediately
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      // Act: send a message (don't await — we want to inspect mid-flight state)
      const promise = chatState.sendMessage('Hello Nova');

      // Assert: user message added, loading state active
      expect(chatState.messages.length).toBeGreaterThanOrEqual(2); // user msg + placeholder
      expect(chatState.messages[0]).toMatchObject({
        type: 'user',
        text: 'Hello Nova',
      });
      expect(chatState.isLoading).toBe(true);
      expect(chatState.isStreaming).toBe(true);

      await promise;
    });

    it('should not send an empty or whitespace-only message', async () => {
      await chatState.sendMessage('   ');

      expect(chatService.sendMessageStream).not.toHaveBeenCalled();
      expect(chatState.messages).toHaveLength(0);
    });

    it('should not send while already loading', async () => {
      // Arrange: make the first call hang
      vi.mocked(chatService.sendMessageStream).mockImplementationOnce(
        () => new Promise(() => {}), // never resolves
      );

      // Act: fire first message (will hang)
      chatState.sendMessage('First');

      // Try second message while first is in-flight
      await chatState.sendMessage('Second');

      // Assert: only one call to the service
      expect(chatService.sendMessageStream).toHaveBeenCalledTimes(1);
    });

    it('should set error state when sendMessageStream throws', async () => {
      // Arrange
      vi.mocked(chatService.sendMessageStream).mockRejectedValueOnce(new Error('API key expired'));

      // Act
      await chatState.sendMessage('Hello');

      // Assert
      expect(chatState.error).toBe('API key expired');
      expect(chatState.isLoading).toBe(false);
      expect(chatState.isStreaming).toBe(false);

      // The last message should be a system error message
      const lastMsg = chatState.messages[chatState.messages.length - 1];
      expect(lastMsg.type).toBe('system');
      expect(lastMsg.text).toContain('API key expired');
    });

    it('should reset isLoading and isStreaming after successful completion', async () => {
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      await chatState.sendMessage('Test');

      expect(chatState.isLoading).toBe(false);
      expect(chatState.isStreaming).toBe(false);
    });
  });

  describe('appendStreamChunk', () => {
    it('should append to the last assistant message', () => {
      // Arrange: manually add a non-assistant message
      chatState.addSystemMessage('system init');
      // Simulate what sendMessage does: add an assistant placeholder
      // We access messages to construct the state
      chatState.appendStreamChunk('Hello ');
      chatState.appendStreamChunk('World');

      // The last message should be the combined assistant text
      const lastMsg = chatState.messages[chatState.messages.length - 1];
      expect(lastMsg.type).toBe('assistant');
      expect(lastMsg.text).toBe('Hello World');
    });

    it('should create a new assistant message if last message is not assistant', () => {
      chatState.addSystemMessage('system message');
      chatState.appendStreamChunk('First chunk');

      const lastMsg = chatState.messages[chatState.messages.length - 1];
      expect(lastMsg.type).toBe('assistant');
      expect(lastMsg.text).toBe('First chunk');
    });
  });

  describe('reset', () => {
    it('should clear all state to initial values', async () => {
      // Arrange: put store in a non-default state
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);
      await chatState.sendMessage('Hello');

      // Act
      chatState.reset();

      // Assert
      expect(chatState.messages).toEqual([]);
      expect(chatState.isLoading).toBe(false);
      expect(chatState.isStreaming).toBe(false);
      expect(chatState.error).toBeNull();
    });
  });

  describe('addSystemMessage', () => {
    it('should add a system message with timestamp', () => {
      chatState.addSystemMessage('Connection established');

      expect(chatState.messages).toHaveLength(1);
      expect(chatState.messages[0]).toMatchObject({
        type: 'system',
        text: 'Connection established',
      });
      expect(chatState.messages[0].timestamp).toBeDefined();
    });
  });
});
