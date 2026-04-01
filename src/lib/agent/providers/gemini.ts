/**
 * Gemini Provider - Google AI Integration
 * Fallback provider for ZombieCoder Agent System
 */

export interface GeminiMessage {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

export interface GeminiResponse {
  candidates: Array<{
    content: {
      parts: Array<{ text: string }>;
      role: string;
    };
    finishReason: string;
    index: number;
  }>;
  usageMetadata?: {
    promptTokenCount: number;
    candidatesTokenCount: number;
    totalTokenCount: number;
  };
}

export class GeminiProvider {
  private apiKey: string;
  private model: string = 'gemini-1.5-flash';
  private baseUrl: string = 'https://generativelanguage.googleapis.com/v1beta';
  private timeout: number = 30000;

  constructor() {
    this.apiKey = process.env.GEMINI_API_KEY || '';
  }

  /**
   * Check if Gemini is configured
   */
  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  /**
   * Convert standard messages to Gemini format
   */
  private convertMessages(messages: Array<{ role: string; content: string }>): GeminiMessage[] {
    return messages.map(msg => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }]
    }));
  }

  /**
   * Send message to Gemini API
   */
  async sendMessage(messages: Array<{ role: string; content: string }>): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('Gemini API key not configured');
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const geminiMessages = this.convertMessages(messages);

      const response = await fetch(
        `${this.baseUrl}/models/${this.model}:generateContent?key=${this.apiKey}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: geminiMessages,
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: 2048,
            },
          }),
          signal: controller.signal,
        }
      );

      clearTimeout(timeoutId);

      if (!response.ok) {
        const error = await response.json();
        throw new Error(`Gemini error: ${error.error?.message || response.statusText}`);
      }

      const data: GeminiResponse = await response.json();
      return data.candidates[0]?.content?.parts?.[0]?.text || '';
    } catch (err) {
      console.error('[Gemini] Error:', err);
      throw err;
    }
  }

  /**
   * Check if Gemini API is accessible
   */
  async isAvailable(): Promise<boolean> {
    if (!this.isConfigured()) {
      return false;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(
        `${this.baseUrl}/models?key=${this.apiKey}`,
        {
          signal: controller.signal,
        }
      );

      clearTimeout(timeoutId);
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Log usage to database (placeholder for analytics)
   */
  async logUsage(
    sessionId: string,
    userId: string,
    input: string,
    output: string,
    tokensUsed?: number
  ): Promise<void> {
    console.log('[Gemini] Usage logged:', {
      sessionId,
      userId,
      model: this.model,
      inputLength: input.length,
      outputLength: output.length,
      tokensUsed: tokensUsed || 0,
      timestamp: new Date().toISOString(),
    });
  }
}

// Singleton instance
let geminiProvider: GeminiProvider | null = null;

export function getGeminiProvider(): GeminiProvider {
  if (!geminiProvider) {
    geminiProvider = new GeminiProvider();
  }
  return geminiProvider;
}

export default GeminiProvider;
