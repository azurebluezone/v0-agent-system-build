import { getDbClient } from '../db/client';
import { getOllamaProvider } from './providers/ollama';
import { getOpenAIProvider } from './providers/openai';
import { getGeminiProvider } from './providers/gemini';
import type { OllamaMessage } from './providers/ollama';

/**
 * Agent Executor - Orchestrates AI provider fallback chain
 * Primary: Ollama (local, free)
 * Fallback 1: OpenAI (cloud, paid)
 * Fallback 2: Gemini (cloud, free tier)
 * Fallback 3: Manual (user provides input)
 */
export class AgentExecutor {
  private sessionId: string;
  private userId: string;
  private agentId: string = 'default-agent';

  constructor(sessionId: string, userId: string) {
    this.sessionId = sessionId;
    this.userId = userId;
  }

  /**
   * Execute agent - get AI response with fallback chain
   */
  async execute(messages: OllamaMessage[]): Promise<{
    content: string;
    provider: 'ollama' | 'openai' | 'gemini' | 'manual';
    executionTime: number;
  }> {
    const startTime = Date.now();

    // Try Ollama first (local, free)
    try {
      console.log('[v0] Trying Ollama provider...');
      const ollama = getOllamaProvider();

      if (await ollama.isAvailable()) {
        const content = await ollama.sendMessage(messages);
        const executionTime = Date.now() - startTime;

        // Log to database
        await ollama.logUsage(
          this.sessionId,
          this.userId,
          JSON.stringify(messages),
          content
        );

        console.log('[v0] Ollama success, time:', executionTime, 'ms');
        return { content, provider: 'ollama', executionTime };
      }
    } catch (err) {
      console.warn('[v0] Ollama failed:', err);
    }

    // Try OpenAI (cloud, fallback)
    try {
      console.log('[v0] Trying OpenAI provider...');
      const openai = getOpenAIProvider();

      if (openai.isConfigured() && (await openai.isAvailable())) {
        const content = await openai.sendMessage(messages);
        const executionTime = Date.now() - startTime;

        await openai.logUsage(
          this.sessionId,
          this.userId,
          JSON.stringify(messages),
          content
        );

        console.log('[v0] OpenAI success, time:', executionTime, 'ms');
        return { content, provider: 'openai', executionTime };
      }
    } catch (err) {
      console.warn('[v0] OpenAI failed:', err);
    }

    // Try Gemini (cloud, free tier fallback)
    try {
      console.log('[v0] Trying Gemini provider...');
      const gemini = getGeminiProvider();

      if (gemini.isConfigured() && (await gemini.isAvailable())) {
        const content = await gemini.sendMessage(messages);
        const executionTime = Date.now() - startTime;

        await gemini.logUsage(
          this.sessionId,
          this.userId,
          JSON.stringify(messages),
          content
        );

        console.log('[v0] Gemini success, time:', executionTime, 'ms');
        return { content, provider: 'gemini' as const, executionTime };
      }
    } catch (err) {
      console.warn('[v0] Gemini failed:', err);
    }

    // Fallback: Return manual instruction
    const content =
      'I could not connect to any AI provider. Please ensure Ollama is running at http://localhost:11434, ' +
      'or configure OPENAI_API_KEY or GEMINI_API_KEY environment variable for cloud fallback.';

    return {
      content,
      provider: 'manual',
      executionTime: Date.now() - startTime,
    };
  }

  /**
   * Store conversation in database
   */
  async storeMessage(
    role: 'user' | 'assistant',
    content: string,
    metadata?: Record<string, any>
  ): Promise<void> {
    const db = getDbClient();

    try {
      await db.message.create({
        data: {
          sessionId: this.sessionId,
          role,
          content,
          metadata: metadata ? JSON.stringify(metadata) : null,
        },
      });
    } catch (err) {
      console.error('[v0] Failed to store message:', err);
    }
  }

  /**
   * Get conversation history
   */
  async getHistory(limit: number = 10): Promise<OllamaMessage[]> {
    const db = getDbClient();

    try {
      const messages = await db.message.findMany({
        where: { sessionId: this.sessionId },
        orderBy: { createdAt: 'asc' },
        take: limit,
      });

      return messages.map((m) => ({
        role: m.role as 'user' | 'assistant' | 'system',
        content: m.content,
      }));
    } catch (err) {
      console.error('[v0] Failed to get history:', err);
      return [];
    }
  }

  /**
   * Create new session
   */
  static async createSession(
    userId: string,
    agentId?: string
  ): Promise<{ id: string; userId: string; agentId: string; createdAt: Date }> {
    const db = getDbClient();

    try {
      const session = await db.session.create({
        data: {
          userId,
          agentId: agentId || 'default-agent',
          agentName: 'Default Agent',
          startTime: new Date(),
          status: 'ACTIVE',
        },
      });

      return {
        id: session.id,
        userId: session.userId,
        agentId: session.agentId || 'default-agent',
        createdAt: session.startTime,
      };
    } catch (err) {
      console.error('[v0] Failed to create session:', err);
      throw err;
    }
  }

  /**
   * Get session by ID
   */
  static async getSession(
    sessionId: string
  ): Promise<{ id: string; userId: string; agentId: string; createdAt: Date } | null> {
    const db = getDbClient();

    try {
      const session = await db.session.findUnique({
        where: { id: sessionId },
      });

      if (!session) return null;

      return {
        id: session.id,
        userId: session.userId,
        agentId: session.agentId || 'default-agent',
        createdAt: session.startTime,
      };
    } catch (err) {
      console.error('[v0] Failed to get session:', err);
      return null;
    }
  }
}

/**
 * Get executor for session
 */
export function getAgentExecutor(sessionId: string, userId: string): AgentExecutor {
  return new AgentExecutor(sessionId, userId);
}
