import { NextRequest, NextResponse } from 'next/server';
import { getDbClient } from '@/src/lib/db/client';
import { verifyJWT } from '@/src/lib/auth/service';
import { getAgentCore } from '@/src/lib/mcp/agent-singleton';

/**
 * Server-Sent Events (SSE) Streaming Endpoint
 * Real-time message streaming for agent interactions
 * Supports long-polling and event streaming
 */

export async function GET(request: NextRequest) {
  try {
    // Verify authentication
    const authHeader = request.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new NextResponse('Unauthorized', { status: 401 });
    }

    const token = authHeader.substring(7);
    const payload = verifyJWT(token);
    if (!payload || !payload.userId) {
      return new NextResponse('Invalid token', { status: 401 });
    }

    const { userId } = payload;
    const sessionId = request.nextUrl.searchParams.get('sessionId');

    if (!sessionId) {
      return new NextResponse('Missing sessionId', { status: 400 });
    }

    // Verify session belongs to user
    const db = getDbClient();
    const session = await db.session.findUnique({
      where: { id: sessionId }
    });

    if (!session || session.userId !== userId) {
      return new NextResponse('Unauthorized', { status: 403 });
    }

    // Setup SSE headers
    const headers = {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Powered-By': 'ZombieCoder',
      'Access-Control-Allow-Origin': '*'
    };

    // Create response stream
    const stream = new ReadableStream({
      async start(controller) {
        try {
          // Send initial connection message
          controller.enqueue(
            `data: ${JSON.stringify({
              type: 'connected',
              sessionId,
              timestamp: new Date().toISOString()
            })}\n\n`
          );

          // Fetch existing messages for context
          const messages = await db.message.findMany({
            where: { sessionId },
            orderBy: { createdAt: 'desc' },
            take: 20
          });

          // Send message history
          for (const msg of messages.reverse()) {
            controller.enqueue(
              `data: ${JSON.stringify({
                type: 'message',
                role: msg.role,
                content: msg.content,
                timestamp: msg.createdAt.toISOString()
              })}\n\n`
            );
          }

          // Keep connection alive with heartbeat
          const heartbeatInterval = setInterval(() => {
            controller.enqueue(
              `data: ${JSON.stringify({
                type: 'heartbeat',
                timestamp: new Date().toISOString()
              })}\n\n`
            );
          }, 30000); // 30 second heartbeat

          // Listen for new messages (in production, use message queue)
          const messageCheckInterval = setInterval(async () => {
            try {
              const latestMessages = await db.message.findMany({
                where: { sessionId },
                orderBy: { createdAt: 'desc' },
                take: 1
              });

              if (latestMessages.length > 0) {
                const msg = latestMessages[0];
                controller.enqueue(
                  `data: ${JSON.stringify({
                    type: 'message',
                    role: msg.role,
                    content: msg.content,
                    timestamp: msg.createdAt.toISOString()
                  })}\n\n`
                );
              }
            } catch (error) {
              console.error('[v0] Error checking messages:', error);
            }
          }, 2000);

          // Cleanup on disconnect
          const cleanup = () => {
            clearInterval(heartbeatInterval);
            clearInterval(messageCheckInterval);
            controller.close();
          };

          // Client abort signal
          request.signal.addEventListener('abort', cleanup);

          // Session timeout (5 minutes)
          const timeoutId = setTimeout(() => {
            controller.enqueue(
              `data: ${JSON.stringify({
                type: 'session_timeout',
                message: 'Session connection timed out'
              })}\n\n`
            );
            cleanup();
          }, 5 * 60 * 1000);

          request.signal.addEventListener('abort', () => {
            clearTimeout(timeoutId);
          });
        } catch (error) {
          console.error('[v0] SSE stream error:', error);
          controller.enqueue(
            `data: ${JSON.stringify({
              type: 'error',
              message: error instanceof Error ? error.message : 'Stream error'
            })}\n\n`
          );
          controller.close();
        }
      }
    });

    return new NextResponse(stream, { headers });
  } catch (error) {
    console.error('[v0] SSE endpoint error:', error);
    return NextResponse.json(
      { error: 'Stream setup failed' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    // Verify authentication
    const authHeader = request.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.substring(7);
    const payload = verifyJWT(token);
    if (!payload || !payload.userId) {
      return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
    }

    const { userId } = payload;
    const body = await request.json();
    const { sessionId, message } = body;

    if (!sessionId || !message) {
      return NextResponse.json(
        { error: 'Missing sessionId or message' },
        { status: 400 }
      );
    }

    // Verify session
    const db = getDbClient();
    const session = await db.session.findUnique({
      where: { id: sessionId }
    });

    if (!session || session.userId !== userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    // Store user message
    await db.message.create({
      data: {
        sessionId,
        role: 'user',
        content: message
      }
    });

    // Process through agent
    const agentCore = getAgentCore();
    const response = await agentCore.processInteraction({
      sessionId,
      userId,
      userMessage: message,
      timestamp: new Date()
    });

    // Store agent response
    await db.message.create({
      data: {
        sessionId,
        role: 'assistant',
        content: response.message,
        metadata: {
          confidence: response.confidence,
          toolUsed: response.toolUse
        }
      }
    });

    return NextResponse.json({
      sessionId,
      message: response.message,
      confidence: response.confidence,
      toolUsed: response.toolUse,
      timestamp: response.timestamp
    });
  } catch (error) {
    console.error('[v0] SSE POST error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Processing failed' },
      { status: 500 }
    );
  }
}
