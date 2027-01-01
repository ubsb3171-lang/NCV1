// src/lib/features/chat/stores/chatStore.svelte.ts
import type { ChatMessage, ChatMessageSnapshot, ChatTurnVersion } from '$lib/types';
import { chatService } from '$lib/features/chat/services/chatService';
import { getChatErrorMessage } from '$lib/features/chat/messages';
import { combineUserText, getCombinedUserText } from '$lib/features/chat/messageContent';

type ConversationTurn = { role: 'user' | 'assistant'; text: string };

const MAX_CONTEXT_MESSAGES = 20;
const MAX_CONTEXT_CHARS = 24_000;
const CHAT_FORMATTING_SYSTEM_PROMPT =
  "Respond in the user's language and format conversationally in Markdown. Use prose by default, with headings, lists, emphasis, links, blockquotes, inline code, or fenced code when they help. Use a table only when requested or when information is genuinely easier to compare in rows and columns; do not force explanations or lists into tables. When a table is appropriate, use a GitHub-flavored Markdown table with a header row and separator row. Do not align columns with spaces or tabs, and never put a table in a code block.";

function findLastIndex(
  messages: ChatMessage[],
  predicate: (message: ChatMessage, index: number) => boolean,
): number {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (predicate(messages[index], index)) return index;
  }
  return -1;
}

class ChatStore {
  // Core state
  messages = $state<ChatMessage[]>(chatService.getInitialMessages());
  isLoading = $state(false);
  isStreaming = $state(false);
  error = $state<string | null>(null);
  private requestSequence = 0;
  private activeRequest: {
    id: number;
    controller: AbortController;
    assistantIndex: number;
  } | null = null;

  /**
   * Send a user message and stream the AI response.
   * Each chunk updates the last assistant message reactively.
   */
  async sendMessage(typedText: string, pastes: string[] = []) {
    const userInput = combineUserText(typedText, pastes);
    if (!userInput || this.isLoading) return;

    this.messages = [
      ...this.messages,
      {
        type: 'user',
        text: typedText,
        ...(pastes.length > 0 ? { pastes: [...pastes] } : {}),
        timestamp: Date.now(),
      },
    ];
    const assistantIndex = this.messages.length;
    this.messages = [
      ...this.messages,
      {
        type: 'assistant',
        text: '',
        timestamp: Date.now(),
        thinkingStartedAt: Date.now(),
      },
    ];
    await this.generateResponse(
      userInput,
      assistantIndex,
      this.buildConversationHistory(assistantIndex - 1),
    );
  }

  async editLastUserMessage(userIndex: number, typedText: string, pastes: string[] = []) {
    if (this.isLoading || this.messages[userIndex]?.type !== 'user') return;
    if (findLastIndex(this.messages, (message) => message.type === 'user') !== userIndex) return;

    const userInput = combineUserText(typedText, pastes);
    if (!userInput) return;

    let assistantIndex = -1;
    for (let index = userIndex + 1; index < this.messages.length; index++) {
      if (this.messages[index].type === 'user') break;
      if (this.messages[index].type === 'assistant') {
        assistantIndex = index;
        break;
      }
    }

    const currentUser = this.messages[userIndex];
    const currentAssistant = assistantIndex >= 0 ? this.messages[assistantIndex] : undefined;
    const priorVersions =
      currentAssistant?.type === 'assistant'
        ? this.getTurnVersions(currentUser, currentAssistant)
        : [];
    const updatedUser: ChatMessage = {
      type: 'user',
      text: typedText,
      ...(pastes.length > 0 ? { pastes: [...pastes] } : {}),
      timestamp: Date.now(),
    };
    const assistantPlaceholder: ChatMessage = {
      type: 'assistant',
      text: '',
      timestamp: Date.now(),
      thinkingStartedAt: Date.now(),
    };
    const turnVersions =
      currentAssistant?.type === 'assistant'
        ? [
            ...priorVersions,
            {
              user: this.snapshotUser(updatedUser),
              assistant: this.snapshotAssistant(assistantPlaceholder),
            },
          ]
        : undefined;
    if (turnVersions) {
      updatedUser.turnVersions = turnVersions;
      updatedUser.selectedTurnVersion = turnVersions.length - 1;
    }

    const updatedMessages = [...this.messages];
    updatedMessages[userIndex] = updatedUser;
    if (assistantIndex < 0) {
      assistantIndex = updatedMessages.length;
      updatedMessages.push(assistantPlaceholder);
    } else {
      updatedMessages[assistantIndex] = assistantPlaceholder;
    }

    this.messages = updatedMessages;
    this.error = null;
    await this.generateResponse(
      userInput,
      assistantIndex,
      this.buildConversationHistory(userIndex),
    );
  }

  async retryLastAnswer() {
    if (this.isLoading) return;
    const userIndex = findLastIndex(this.messages, (message) => message.type === 'user');
    if (userIndex < 0) return;

    let assistantIndex = findLastIndex(
      this.messages,
      (message, index) => index > userIndex && message.type === 'assistant',
    );
    if (assistantIndex < 0) {
      assistantIndex = this.messages.length;
      this.messages = [
        ...this.messages,
        {
          type: 'assistant',
          text: '',
          timestamp: Date.now(),
          thinkingStartedAt: Date.now(),
        },
      ];
    } else {
      const previous = this.messages[assistantIndex];
      if (previous?.type !== 'assistant') return;
      const user = this.messages[userIndex];
      if (user.type !== 'user') return;
      const assistantPlaceholder: ChatMessage = {
        ...previous,
        text: '',
        status: undefined,
        notice: undefined,
        errorDetails: undefined,
        requiresSettings: undefined,
        thinkingStartedAt: Date.now(),
        thinkingDurationMs: undefined,
        thinkingSummary: undefined,
      };
      const turnVersions = [
        ...this.getTurnVersions(user, previous),
        {
          user: this.snapshotUser(user),
          assistant: this.snapshotAssistant(assistantPlaceholder),
        },
      ];
      const updatedMessages = [...this.messages];
      updatedMessages[userIndex] = {
        ...user,
        turnVersions,
        selectedTurnVersion: turnVersions.length - 1,
      };
      updatedMessages[assistantIndex] = assistantPlaceholder;
      this.messages = updatedMessages;
    }

    this.error = null;
    await this.generateResponse(
      getCombinedUserText(this.messages[userIndex]),
      assistantIndex,
      this.buildConversationHistory(userIndex),
    );
  }

  stopGeneration() {
    const request = this.activeRequest;
    if (!request) return;

    request.controller.abort();
    const message = this.messages[request.assistantIndex];
    if (message?.type === 'assistant') {
      this.messages = this.messages.map((current, index) =>
        index === request.assistantIndex
          ? {
              ...current,
              status: 'stopped',
              notice: 'အဖြေကို ရပ်လိုက်ပါပြီ',
              ...this.thinkingDuration(current),
            }
          : current,
      );
      this.syncAssistantTurnVersion(request.assistantIndex);
    }
    this.activeRequest = null;
    this.isLoading = false;
    this.isStreaming = false;
    this.error = null;
  }

  private async generateResponse(
    userInput: string,
    assistantIndex: number,
    history: ConversationTurn[],
  ) {
    const request = {
      id: ++this.requestSequence,
      controller: new AbortController(),
      assistantIndex,
    };
    this.activeRequest = request;
    this.isLoading = true;
    this.isStreaming = true;
    this.error = null;

    try {
      await chatService.sendMessageStream(
        userInput,
        (chunk: string) => {
          if (this.activeRequest?.id !== request.id || request.controller.signal.aborted) return;
          this.appendChunkAt(request.assistantIndex, chunk);
        },
        history,
        {
          systemPrompt: CHAT_FORMATTING_SYSTEM_PROMPT,
          signal: request.controller.signal,
          thinking: { level: 'LOW', includeThoughts: true },
          onThought: (chunk: string) => {
            if (this.activeRequest?.id !== request.id || request.controller.signal.aborted) return;
            this.appendThoughtAt(request.assistantIndex, chunk);
          },
        },
      );
    } catch (err) {
      if (this.activeRequest?.id !== request.id) return;
      if (
        request.controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }

      const errorMessage = getChatErrorMessage(err);
      this.error = errorMessage.message;
      this.messages = this.messages.map((message, index) =>
        index === request.assistantIndex && message.type === 'assistant'
          ? {
              ...message,
              status: 'error',
              notice: errorMessage.message,
              errorDetails: errorMessage.details,
              requiresSettings: errorMessage.requiresSettings,
              ...this.thinkingDuration(message),
            }
          : message,
      );
      this.syncAssistantTurnVersion(request.assistantIndex);
    } finally {
      if (this.activeRequest?.id === request.id) {
        const message = this.messages[request.assistantIndex];
        if (message?.type === 'assistant' && message.thinkingDurationMs === undefined) {
          this.messages = this.messages.map((current, index) =>
            index === request.assistantIndex
              ? { ...current, ...this.thinkingDuration(current) }
              : current,
          );
        }
        this.syncAssistantTurnVersion(request.assistantIndex);
        this.activeRequest = null;
        this.isLoading = false;
        this.isStreaming = false;
      }
    }
  }

  /**
   * Clear all messages and reset to initial state.
   */
  reset() {
    this.activeRequest?.controller.abort();
    this.activeRequest = null;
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

  private appendChunkAt(index: number, chunk: string) {
    const message = this.messages[index];
    if (message?.type !== 'assistant') return;
    this.messages = this.messages.map((current, currentIndex) =>
      currentIndex === index
        ? {
            ...current,
            text: current.text + chunk,
            ...(!current.text ? this.thinkingDuration(current) : {}),
          }
        : current,
    );
    this.syncAssistantTurnVersion(index);
  }

  private appendThoughtAt(index: number, chunk: string) {
    const message = this.messages[index];
    if (message?.type !== 'assistant') return;
    this.messages = this.messages.map((current, currentIndex) =>
      currentIndex === index
        ? {
            ...current,
            thinkingSummary: chunk ? `${current.thinkingSummary ?? ''}${chunk}` : undefined,
          }
        : current,
    );
    this.syncAssistantTurnVersion(index);
  }

  selectTurnVersion(userIndex: number, versionIndex: number) {
    if (this.isLoading) return;
    const user = this.messages[userIndex];
    if (
      user?.type !== 'user' ||
      !user.turnVersions ||
      !Number.isInteger(versionIndex) ||
      versionIndex < 0 ||
      versionIndex >= user.turnVersions.length
    ) {
      return;
    }

    let assistantIndex = -1;
    for (let index = userIndex + 1; index < this.messages.length; index++) {
      if (this.messages[index].type === 'user') break;
      if (this.messages[index].type === 'assistant') {
        assistantIndex = index;
        break;
      }
    }
    if (assistantIndex < 0) return;

    const assistant = this.messages[assistantIndex];
    if (assistant.type !== 'assistant') return;
    const turnVersions = this.snapshotCurrentTurnVersions(user, assistant);
    if (!turnVersions) return;

    const version = turnVersions[versionIndex];
    const updatedMessages = [...this.messages];
    updatedMessages[userIndex] = {
      ...user,
      turnVersions,
      text: version.user.text,
      pastes: version.user.pastes,
      timestamp: version.user.timestamp,
      selectedTurnVersion: versionIndex,
    };
    updatedMessages[assistantIndex] = {
      ...assistant,
      text: version.assistant.text,
      timestamp: version.assistant.timestamp,
      status: version.assistant.status,
      notice: version.assistant.notice,
      errorDetails: version.assistant.errorDetails,
      requiresSettings: version.assistant.requiresSettings,
      thinkingStartedAt: version.assistant.thinkingStartedAt,
      thinkingDurationMs: version.assistant.thinkingDurationMs,
      thinkingSummary: version.assistant.thinkingSummary,
    };
    this.messages = updatedMessages;
  }

  private snapshotUser(message: ChatMessage): ChatTurnVersion['user'] {
    return {
      text: message.text,
      ...(message.pastes ? { pastes: [...message.pastes] } : {}),
      ...(message.timestamp !== undefined ? { timestamp: message.timestamp } : {}),
    };
  }

  private snapshotAssistant(message: ChatMessage): ChatMessageSnapshot {
    return {
      text: message.text,
      ...(message.timestamp !== undefined ? { timestamp: message.timestamp } : {}),
      ...(message.status ? { status: message.status } : {}),
      ...(message.notice ? { notice: message.notice } : {}),
      ...(message.errorDetails ? { errorDetails: message.errorDetails } : {}),
      ...(message.requiresSettings ? { requiresSettings: true } : {}),
      ...(message.thinkingStartedAt !== undefined
        ? { thinkingStartedAt: message.thinkingStartedAt }
        : {}),
      ...(message.thinkingDurationMs !== undefined
        ? { thinkingDurationMs: message.thinkingDurationMs }
        : {}),
      ...(message.thinkingSummary ? { thinkingSummary: message.thinkingSummary } : {}),
    };
  }

  private snapshotCurrentTurnVersions(
    user: ChatMessage,
    assistant: ChatMessage,
  ): ChatTurnVersion[] | undefined {
    if (user.type !== 'user' || assistant.type !== 'assistant' || !user.turnVersions?.length) {
      return;
    }

    const selectedIndex = Math.min(
      Math.max(0, user.selectedTurnVersion ?? user.turnVersions.length - 1),
      user.turnVersions.length - 1,
    );
    const turnVersions = [...user.turnVersions];
    turnVersions[selectedIndex] = {
      user: this.snapshotUser(user),
      assistant: this.snapshotAssistant(assistant),
    };
    return turnVersions;
  }

  private getTurnVersions(user: ChatMessage, assistant: ChatMessage): ChatTurnVersion[] {
    const turnVersions = this.snapshotCurrentTurnVersions(user, assistant);
    if (turnVersions) {
      const selectedIndex = Math.min(
        Math.max(0, user.selectedTurnVersion ?? turnVersions.length - 1),
        turnVersions.length - 1,
      );
      return turnVersions.slice(0, selectedIndex + 1);
    }
    return [{ user: this.snapshotUser(user), assistant: this.snapshotAssistant(assistant) }];
  }

  private syncAssistantTurnVersion(assistantIndex: number) {
    const userIndex = findLastIndex(
      this.messages.slice(0, assistantIndex),
      (message) => message.type === 'user',
    );
    if (userIndex < 0) return;
    const user = this.messages[userIndex];
    const assistant = this.messages[assistantIndex];
    const selectedIndex = user.selectedTurnVersion;
    if (
      user.type !== 'user' ||
      !user.turnVersions ||
      selectedIndex === undefined ||
      !user.turnVersions[selectedIndex] ||
      assistant?.type !== 'assistant'
    ) {
      return;
    }

    const turnVersions = [...user.turnVersions];
    turnVersions[selectedIndex] = {
      user: this.snapshotUser(user),
      assistant: this.snapshotAssistant(assistant),
    };
    this.messages = this.messages.map((message, index) =>
      index === userIndex ? { ...message, turnVersions } : message,
    );
  }

  private thinkingDuration(message: ChatMessage): { thinkingDurationMs?: number } {
    if (message.thinkingDurationMs !== undefined || message.thinkingStartedAt === undefined) {
      return {};
    }
    return { thinkingDurationMs: Math.max(0, Date.now() - message.thinkingStartedAt) };
  }

  private buildConversationHistory(beforeIndex: number): ConversationTurn[] {
    const pairs: ConversationTurn[][] = [];
    let unansweredUser: string | null = null;

    for (let index = 0; index < beforeIndex; index++) {
      const message = this.messages[index];
      if (message.type === 'user') {
        const userText = getCombinedUserText(message);
        unansweredUser = userText || null;
        continue;
      }
      if (message.type !== 'assistant' || unansweredUser === null) continue;

      const userText = unansweredUser;
      unansweredUser = null;
      if (message.status === 'error' || !message.text.trim()) continue;
      pairs.push([
        { role: 'user', text: userText },
        { role: 'assistant', text: message.text },
      ]);
    }

    let firstIncludedPair = pairs.length;
    let includedCharacters = 0;
    while (firstIncludedPair > 0) {
      const pair = pairs[firstIncludedPair - 1];
      const pairCharacters = pair[0].text.length + pair[1].text.length;
      const includedMessages = (pairs.length - firstIncludedPair + 1) * 2;
      if (
        includedMessages > MAX_CONTEXT_MESSAGES ||
        includedCharacters + pairCharacters > MAX_CONTEXT_CHARS
      ) {
        break;
      }
      includedCharacters += pairCharacters;
      firstIncludedPair--;
    }

    return pairs.slice(firstIncludedPair).flat();
  }
}

export const chatState = new ChatStore();
