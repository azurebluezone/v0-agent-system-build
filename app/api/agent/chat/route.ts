import { NextRequest } from 'next/server';
import { getDbClient } from '@/src/lib/db/client';
import { getProviderManager } from '@/src/lib/agent/provider';
import { success, error, validationError, parseRequestBody } from '@/src/lib/api/response';
import { verifyJWT } from '@/src/lib/auth/service';

interface ChatRequest {
  sessionId: string;
  message: string;
}

/**
 * POST /api/agent/chat
 * Send a message to an agent and get a response
 * Real implementation with AI provider integration
 */
export async function POST(request: NextRequest) {
  try {
    // Verify authentication
    const authHeader = request.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return error('Missing or invalid authorization', 401);
    }

    const token = authHeader.substring(7);
    const payload = await verifyJWT(token);
    if (!payload || !payload.userId) {
      return error('Invalid or expired token', 401);
    }

    // Parse request
    const parseResult = await parseRequestBody<ChatRequest>(request);
    if (!parseResult.success) {
      return validationError({ message: ['Invalid request'] });
    }

    const { sessionId, message } = parseResult.data || {};

    // Validate input
    if (!sessionId || !message || message.trim().length === 0) {
      return validationError({
        sessionId: sessionId ? [] : ['Session ID required'],
        message: !message || message.trim().length === 0 ? ['Message cannot be empty'] : [],
      });
    }

    const db = getDbClient();

    // Verify session exists and user owns it
    const session = await db.session.findUnique({
      where: { id: sessionId },
      include: {
        user: true,
      },
    });

    if (!session) {
      return error('Session not found', 404);
    }

    if (session.userId !== payload.userId) {
      return error('Not authorized to access this session', 403);
    }

    if (session.status !== 'ACTIVE') {
      return error('Session is not active', 400);
    }

    // Store user message
    const userMessage = await db.message.create({
      data: {
        sessionId,
        role: 'user',
        content: message,
        metadata: JSON.stringify({
          userId: payload.userId,
          timestamp: new Date().toISOString(),
        }),
      },
    });

    // Get conversation history (last 10 messages for context)
    const history = await db.message.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
      take: -10, // Last 10
    });

    // Build message context
    const messages = history.map((msg) => ({
      role: msg.role as 'user' | 'assistant' | 'system',
      content: msg.content,
    }));

    // Get AI response
    const providerManager = getProviderManager();
    const aiResponse = await providerManager.sendMessage(messages);

    // Store assistant message
    const assistantMessage = await db.message.create({
      data: {
        sessionId,
        role: 'assistant',
        content: aiResponse.content,
        metadata: JSON.stringify({
          provider: aiResponse.provider,
          model: aiResponse.model,
          tokensUsed: aiResponse.tokensUsed,
          executionTime: aiResponse.executionTime,
        }),
      },
    });

    // Log interaction
    await db.auditLog.create({
      data: {
        userId: payload.userId,
        action: 'AGENT_MESSAGE_SENT',
        resourceType: 'SESSION',
        resourceId: sessionId,
        status: 'SUCCESS',
        details: JSON.stringify({
          provider: aiResponse.provider,
          messageLength: message.length,
          responseLength: aiResponse.content.length,
        }),
      },
    });

    return success(
      {
        userMessage: {
          id: userMessage.id,
          role: 'user',
          content: userMessage.content,
          timestamp: userMessage.createdAt,
        },
        assistantMessage: {
          id: assistantMessage.id,
          role: 'assistant',
          content: assistantMessage.content,
          timestamp: assistantMessage.createdAt,
          metadata: {
            provider: aiResponse.provider,
            model: aiResponse.model,
            executionTime: aiResponse.executionTime,
          },
        },
      },
      200
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[v0] Chat endpoint error:', message);

    // Log error
    try {
      const db = getDbClient();
      await db.auditLog.create({
        data: {
          userId: 'system',
          action: 'AGENT_MESSAGE_FAILED',
          resourceType: 'SESSION',
          resourceId: 'unknown',
          status: 'FAILED',
          details: JSON.stringify({ error: message }),
        },
      });
    } catch {
      // Silent fail on audit log
    }

    return error(message, 500);
  }
}

/**
 * GET /api/agent/chat
 * Get conversation history for a session
 */
export async function GET(request: NextRequest) {
  try {
    // Verify authentication
    const authHeader = request.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return error('Missing or invalid authorization', 401);
    }

    const token = authHeader.substring(7);
    const payload = await verifyJWT(token);
    if (!payload || !payload.userId) {
      return error('Invalid or expired token', 401);
    }

    // Get sessionId from query
    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get('sessionId');

    if (!sessionId) {
      return validationError({ sessionId: ['Session ID required'] });
    }

    const db = getDbClient();

    // Verify session exists and user owns it
    const session = await db.session.findUnique({
      where: { id: sessionId },
    });

    if (!session) {
      return error('Session not found', 404);
    }

    if (session.userId !== payload.userId) {
      return error('Not authorized to access this session', 403);
    }

    // Get all messages
    const messages = await db.message.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
    });

    return success({
      sessionId,
      messageCount: messages.length,
      messages: messages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        timestamp: msg.createdAt,
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return error(message, 500);
  }
}
