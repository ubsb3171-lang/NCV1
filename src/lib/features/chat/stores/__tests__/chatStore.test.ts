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

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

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
      expect(chatState.messages[1]).toMatchObject({
        type: 'assistant',
        thinkingStartedAt: expect.any(Number),
      });

      await promise;
    });

    it('defaults to conversational Markdown instead of forcing tables', async () => {
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      await chatState.sendMessage('Explain why regular backups matter.');

      const systemPrompt = vi.mocked(chatService.sendMessageStream).mock.calls[0][3]?.systemPrompt;
      expect(systemPrompt).toMatch(/Use prose by default/i);
      expect(systemPrompt).toMatch(/do not force explanations or lists into tables/i);
      expect(systemPrompt).toContain('GitHub-flavored Markdown table');
    });

    it('stores pasted content separately and sends the combined content to the model', async () => {
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      await chatState.sendMessage('Typed prompt', ['pasted one', 'pasted two']);

      expect(chatState.messages[0]).toMatchObject({
        type: 'user',
        text: 'Typed prompt',
        pastes: ['pasted one', 'pasted two'],
      });
      expect(chatService.sendMessageStream).toHaveBeenCalledWith(
        'Typed prompt\n\npasted one\npasted two',
        expect.any(Function),
        [],
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it('keeps thought summaries outside answer text and conversation history', async () => {
      vi.mocked(chatService.sendMessageStream)
        .mockImplementationOnce(async (_input, onChunk, _history, options) => {
          options?.onThought?.('private summary');
          onChunk('visible answer');
        })
        .mockResolvedValueOnce(undefined);

      await chatState.sendMessage('First question');
      expect(chatState.messages[1]).toMatchObject({
        text: 'visible answer',
        thinkingSummary: 'private summary',
      });

      await chatState.sendMessage('Follow-up');

      expect(chatService.sendMessageStream).toHaveBeenNthCalledWith(
        1,
        'First question',
        expect.any(Function),
        [],
        expect.objectContaining({
          thinking: { level: 'LOW', includeThoughts: true },
          onThought: expect.any(Function),
        }),
      );
      expect(chatService.sendMessageStream).toHaveBeenNthCalledWith(
        2,
        'Follow-up',
        expect.any(Function),
        [
          { role: 'user', text: 'First question' },
          { role: 'assistant', text: 'visible answer' },
        ],
        expect.anything(),
      );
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

    it('keeps partial text and shows a localized error without exposing an API key', async () => {
      const apiKey = `AIzaSyA${'1'.repeat(30)}`;
      vi.mocked(chatService.sendMessageStream).mockImplementationOnce(
        async (_input, onChunk, _history, options) => {
          options?.onThought?.('private summary');
          onChunk('partial answer');
          throw new Error(`HTTP 401: API key not valid; key=${apiKey}`);
        },
      );

      await chatState.sendMessage('Hello');

      expect(chatState.error).toBe('API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။');
      expect(chatState.isLoading).toBe(false);
      expect(chatState.isStreaming).toBe(false);

      const lastMsg = chatState.messages[chatState.messages.length - 1];
      expect(lastMsg).toMatchObject({
        type: 'assistant',
        text: 'partial answer',
        status: 'error',
        thinkingSummary: 'private summary',
        notice: 'API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။',
        requiresSettings: true,
      });
      expect(lastMsg.errorDetails).toContain('[REDACTED]');
      expect(lastMsg.errorDetails).not.toContain(apiKey);
      expect(chatState.messages.some((message) => message.text.includes('[ERROR]:'))).toBe(false);
    });

    it('shows the missing-key message and settings action when there is no response text', async () => {
      vi.mocked(chatService.sendMessageStream).mockRejectedValueOnce(
        new Error('API Key is missing. Please set your Gemini API Key in Settings.'),
      );

      await chatState.sendMessage('Hello');

      expect(chatState.messages[1]).toMatchObject({
        type: 'assistant',
        text: '',
        status: 'error',
        notice: 'Gemini API key မထည့်ရသေးပါ။',
        requiresSettings: true,
      });
    });

    it('should reset isLoading and isStreaming after successful completion', async () => {
      vi.mocked(chatService.sendMessageStream).mockImplementationOnce(async (_input, onChunk) => {
        onChunk('answer');
      });

      await chatState.sendMessage('Test');

      expect(chatState.isLoading).toBe(false);
      expect(chatState.isStreaming).toBe(false);
      expect(chatState.messages[1].thinkingDurationMs).toEqual(expect.any(Number));
    });

    it('stops immediately and ignores late chunks and completion from an older request', async () => {
      const first = deferred<void>();
      const second = deferred<void>();
      let firstChunk!: (chunk: string) => void;
      let firstThought!: (chunk: string) => void;
      let secondChunk!: (chunk: string) => void;
      let firstSignal: AbortSignal | undefined;

      vi.mocked(chatService.sendMessageStream)
        .mockImplementationOnce((_input, onChunk, _history, options) => {
          firstChunk = onChunk;
          firstThought = options?.onThought ?? (() => {});
          firstSignal = options?.signal;
          return first.promise;
        })
        .mockImplementationOnce((_input, onChunk) => {
          secondChunk = onChunk;
          return second.promise;
        });

      const firstRequest = chatState.sendMessage('First');
      firstThought('summary before stop');
      firstChunk('partial answer');

      chatState.stopGeneration();

      expect(firstSignal?.aborted).toBe(true);
      expect(chatState.isLoading).toBe(false);
      expect(chatState.isStreaming).toBe(false);
      expect(chatState.messages[chatState.messages.length - 1]).toMatchObject({
        type: 'assistant',
        text: 'partial answer',
        status: 'stopped',
        thinkingSummary: 'summary before stop',
        notice: 'အဖြေကို ရပ်လိုက်ပါပြီ',
      });

      const secondRequest = chatState.sendMessage('Second');
      expect(chatService.sendMessageStream).toHaveBeenLastCalledWith(
        'Second',
        expect.any(Function),
        [
          { role: 'user', text: 'First' },
          { role: 'assistant', text: 'partial answer' },
        ],
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      firstChunk('late chunk');
      first.resolve();
      await firstRequest;

      expect(chatState.isLoading).toBe(true);
      expect(chatState.messages[chatState.messages.length - 1]).toMatchObject({
        type: 'assistant',
        text: '',
      });
      secondChunk('second answer');
      second.resolve();
      await secondRequest;

      expect(chatState.messages[chatState.messages.length - 1]).toMatchObject({
        type: 'assistant',
        text: 'second answer',
      });
      expect(chatState.isLoading).toBe(false);
    });

    it('keeps the user message and stop notice when stopped before the first chunk', async () => {
      const request = deferred<void>();
      let onThought!: (chunk: string) => void;
      vi.mocked(chatService.sendMessageStream).mockImplementationOnce(
        (_input, _onChunk, _history, options) => {
          onThought = options?.onThought ?? (() => {});
          return request.promise;
        },
      );

      const pending = chatState.sendMessage('No answer yet');
      onThought('thought before stop');
      chatState.stopGeneration();

      expect(chatState.messages).toHaveLength(2);
      expect(chatState.messages[0]).toMatchObject({ type: 'user', text: 'No answer yet' });
      expect(chatState.messages[1]).toMatchObject({
        type: 'assistant',
        text: '',
        thinkingSummary: 'thought before stop',
        status: 'stopped',
        notice: 'အဖြေကို ရပ်လိုက်ပါပြီ',
      });
      expect(chatState.isLoading).toBe(false);

      request.resolve();
      await pending;
      await chatState.sendMessage('Follow-up');
      expect(chatService.sendMessageStream).toHaveBeenNthCalledWith(
        2,
        'Follow-up',
        expect.any(Function),
        [],
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it('retries the latest answer without duplicating its user message', async () => {
      vi.mocked(chatService.sendMessageStream)
        .mockImplementationOnce(async (_input, onChunk) => onChunk('first answer'))
        .mockImplementationOnce(async (_input, onChunk) => onChunk('retried answer'));

      await chatState.sendMessage('Retry this', ['source excerpt']);
      await chatState.retryLastAnswer();

      expect(chatService.sendMessageStream).toHaveBeenNthCalledWith(
        2,
        'Retry this\n\nsource excerpt',
        expect.any(Function),
        [],
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(chatState.messages.filter((message) => message.type === 'user')).toHaveLength(1);
      expect(chatState.messages[chatState.messages.length - 1]).toMatchObject({
        type: 'assistant',
        text: 'retried answer',
      });
      expect(chatState.messages[0]).toMatchObject({
        type: 'user',
        selectedTurnVersion: 1,
        turnVersions: [
          {
            user: { text: 'Retry this', pastes: ['source excerpt'] },
            assistant: { text: 'first answer' },
          },
          {
            user: { text: 'Retry this', pastes: ['source excerpt'] },
            assistant: { text: 'retried answer' },
          },
        ],
      });

      chatState.selectTurnVersion(0, 0);
      expect(chatState.messages[0]).toMatchObject({
        text: 'Retry this',
        selectedTurnVersion: 0,
      });
      expect(chatState.messages[1]).toMatchObject({ type: 'assistant', text: 'first answer' });

      chatState.selectTurnVersion(0, 1);
      expect(chatState.messages[1]).toMatchObject({ type: 'assistant', text: 'retried answer' });
    });

    it('preserves the active version thought summary when navigating between versions', async () => {
      vi.mocked(chatService.sendMessageStream)
        .mockImplementationOnce(async (_input, onChunk, _history, options) => {
          options?.onThought?.('first version thought');
          onChunk('first answer');
        })
        .mockImplementationOnce(async (_input, onChunk, _history, options) => {
          options?.onThought?.('second version thought');
          onChunk('second answer');
        });

      await chatState.sendMessage('Question');
      await chatState.retryLastAnswer();

      const user = chatState.messages[0];
      if (user.type !== 'user' || !user.turnVersions) throw new Error('Expected versioned turn');
      const staleVersions = [...user.turnVersions];
      staleVersions[1] = {
        ...staleVersions[1],
        assistant: { ...staleVersions[1].assistant, thinkingSummary: undefined },
      };
      chatState.messages = [
        { ...user, turnVersions: staleVersions },
        ...chatState.messages.slice(1),
      ];

      chatState.selectTurnVersion(0, 0);
      chatState.selectTurnVersion(0, 1);

      expect(chatState.messages[1]).toMatchObject({
        type: 'assistant',
        text: 'second answer',
        thinkingSummary: 'second version thought',
      });
    });

    it('replaces a user turn and regenerates it with its pastes', async () => {
      vi.mocked(chatService.sendMessageStream)
        .mockImplementationOnce(async (_input, onChunk) => onChunk('first answer'))
        .mockImplementationOnce(async (_input, onChunk) => onChunk('old answer'))
        .mockImplementationOnce(async (_input, onChunk) => onChunk('new answer'));

      await chatState.sendMessage('First turn');
      await chatState.sendMessage('Old question', ['old source']);

      const lastUserIndex = chatState.messages.map((message) => message.type).lastIndexOf('user');
      await chatState.editUserMessage(lastUserIndex, 'Revised question', ['new source']);

      expect(chatService.sendMessageStream).toHaveBeenNthCalledWith(
        3,
        'Revised question\n\nnew source',
        expect.any(Function),
        [
          { role: 'user', text: 'First turn' },
          { role: 'assistant', text: 'first answer' },
        ],
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(chatState.messages.filter((message) => message.type === 'user')).toHaveLength(2);
      expect(chatState.messages[lastUserIndex]).toMatchObject({
        type: 'user',
        text: 'Revised question',
        pastes: ['new source'],
      });
      expect(chatState.messages[lastUserIndex + 1]).toMatchObject({
        type: 'assistant',
        text: 'new answer',
      });
      expect(chatState.messages[lastUserIndex]).toMatchObject({
        selectedTurnVersion: 1,
        turnVersions: [
          {
            user: { text: 'Old question', pastes: ['old source'] },
            assistant: { text: 'old answer' },
          },
          {
            user: { text: 'Revised question', pastes: ['new source'] },
            assistant: { text: 'new answer' },
          },
        ],
      });

      chatState.selectTurnVersion(lastUserIndex, 0);
      expect(chatState.messages[lastUserIndex]).toMatchObject({
        text: 'Old question',
        pastes: ['old source'],
        selectedTurnVersion: 0,
      });
      expect(chatState.messages[lastUserIndex + 1]).toMatchObject({
        type: 'assistant',
        text: 'old answer',
      });
    });

    it('removes later turns when editing an earlier user message', async () => {
      vi.mocked(chatService.sendMessageStream)
        .mockImplementationOnce(async (_input, onChunk) => onChunk('first answer'))
        .mockImplementationOnce(async (_input, onChunk) => onChunk('second answer'))
        .mockImplementationOnce(async (_input, onChunk) => onChunk('third answer'))
        .mockImplementationOnce(async (_input, onChunk) => onChunk('edited first answer'));

      await chatState.sendMessage('First question');
      await chatState.sendMessage('Second question');
      await chatState.sendMessage('Third question');
      await chatState.editUserMessage(0, 'Revised first question');

      expect(chatState.messages).toHaveLength(2);
      expect(chatState.messages[0]).toMatchObject({
        type: 'user',
        text: 'Revised first question',
        selectedTurnVersion: 1,
        turnVersions: [
          {
            user: { text: 'First question' },
            assistant: { text: 'first answer' },
          },
          {
            user: { text: 'Revised first question' },
            assistant: { text: 'edited first answer' },
          },
        ],
      });
      expect(chatState.messages[1]).toMatchObject({
        type: 'assistant',
        text: 'edited first answer',
      });
      expect(chatService.sendMessageStream).toHaveBeenNthCalledWith(
        4,
        'Revised first question',
        expect.any(Function),
        [],
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it('sends only completed prior pairs and keeps stopped partial answers', async () => {
      chatState.messages = [
        { type: 'system', text: 'system context must not be sent' },
        { type: 'user', text: 'unanswered prompt' },
        { type: 'user', text: 'completed prompt' },
        { type: 'assistant', text: 'completed response' },
        { type: 'user', text: 'failed prompt' },
        { type: 'assistant', text: 'partial failure', status: 'error' },
        { type: 'user', text: 'stopped prompt' },
        { type: 'assistant', text: 'stopped partial', status: 'stopped' },
      ];
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      await chatState.sendMessage('current prompt');

      expect(vi.mocked(chatService.sendMessageStream).mock.calls[0][2] ?? []).toEqual([
        { role: 'user', text: 'completed prompt' },
        { role: 'assistant', text: 'completed response' },
        { role: 'user', text: 'stopped prompt' },
        { role: 'assistant', text: 'stopped partial' },
      ]);
    });

    it('includes separated paste text in conversation history', async () => {
      chatState.messages = [
        { type: 'user', text: 'typed', pastes: ['pasted content'] },
        { type: 'assistant', text: 'answer' },
      ];
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      await chatState.sendMessage('next prompt');

      expect(vi.mocked(chatService.sendMessageStream).mock.calls[0][2]).toEqual([
        { role: 'user', text: 'typed\n\npasted content' },
        { role: 'assistant', text: 'answer' },
      ]);
    });

    it('caps context at 20 messages and drops the oldest whole pairs first', async () => {
      chatState.messages = Array.from({ length: 12 }, (_, index) => [
        { type: 'user' as const, text: `user-${index}` },
        { type: 'assistant' as const, text: `answer-${index}` },
      ]).flat();
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      await chatState.sendMessage('current prompt');

      const history = vi.mocked(chatService.sendMessageStream).mock.calls[0][2] ?? [];
      expect(history).toHaveLength(20);
      expect(history[0]).toEqual({ role: 'user', text: 'user-2' });
      expect(history[history.length - 1]).toEqual({ role: 'assistant', text: 'answer-11' });
    });

    it('caps history at 24,000 characters without splitting pairs', async () => {
      chatState.messages = Array.from({ length: 4 }, (_, index) => [
        { type: 'user' as const, text: `${index}`.repeat(4_000) },
        { type: 'assistant' as const, text: `${index}`.repeat(4_000) },
      ]).flat();
      vi.mocked(chatService.sendMessageStream).mockResolvedValueOnce(undefined);

      await chatState.sendMessage('current prompt');

      const history = vi.mocked(chatService.sendMessageStream).mock.calls[0][2] ?? [];
      expect(history).toHaveLength(6);
      expect(history[0].text).toBe('1'.repeat(4_000));
      expect(history[history.length - 1].text).toBe('3'.repeat(4_000));
      expect(history.reduce((total, message) => total + message.text.length, 0)).toBe(24_000);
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
