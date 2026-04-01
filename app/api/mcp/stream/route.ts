/**
 * MCP SSE (Server-Sent Events) Streaming Endpoint
 * Provides real-time message streaming for sessions
 * Handles subscription and notification delivery
 */

import { NextRequest, NextResponse } from 'next/server';
import { getMCPServer } from '@/lib/mcp/server';
import { validateAuthToken } from '@/lib/api/middleware';
import { getDbClient } from '@/lib/db/client';

class SSEClient {
  private writer: WritableStreamDefaultWriter<any>;
  private userId: string;
  private clientId: string;
  private sessionId: string;

  constructor(
    writer: WritableStreamDefaultWriter<any>,
    userId: string,
    clientId: string,
    sessionId: string
  ) {
    this.writer = writer;
    this.userId = userId;
    this.clientId = clientId;
    this.sessionId = sessionId;
  }

  async sendNotification(data: any) {
    try {
      const message = `data: ${JSON.stringify(data)}\n\n`;
      await this.writer.write(message);
    } catch (error) {
      console.error('[v0] SSE write error:', error);
    }
  }

  async sendResponse(data: any) {
    await this.sendNotification({
      type: 'response',
      data,
      timestamp: new Date()
    });
  }

  async close() {
    try {
      await this.writer.close();
    } catch (error) {
      console.error('[v0] SSE close error:', error);
    }
  }
}

export async function GET(request: NextRequest) {
  try {
    // Validate authentication
    const authHeader = request.headers.get('authorization');
    if (!authHeader) {
      return NextResponse.json(
        { error: 'Missing authorization header' },
        { status: 401 }
      );
    }

    const auth = await validateAuthToken(authHeader);
    if (!auth) {
      return NextResponse.json(
        { error: 'Invalid or expired token' },
        { status: 401 }
      );
    }

    // Get sessionId from query
    const sessionId = request.nextUrl.searchParams.get('sessionId');
    if (!sessionId) {
      return NextResponse.json(
        { error: 'Missing sessionId parameter' },
        { status: 400 }
      );
    }

    // Validate session ownership
    const db = getDbClient();
    const session = await db.session.findUnique({
      where: { id: sessionId }
    });

    if (!session || session.userId !== auth.userId) {
      return NextResponse.json(
        { error: 'Session not found or unauthorized' },
        { status: 403 }
      );
    }

    // Create readable stream for SSE
    const readable = new ReadableStream({
      async start(controller) {
        const clientId = `${auth.userId}-${sessionId}`;
        const writer = controller.writer;

        // Create SSE client
        const sseClient = new SSEClient(
          writer as any,
          auth.userId,
          clientId,
          sessionId
        );

        // Register with MCP server
        const server = getMCPServer();
        server.registerClient(clientId, {
          sendNotification: (notif) => sseClient.sendNotification(notif),
          sendResponse: (resp) => sseClient.sendResponse(resp)
        });

        // Subscribe to session notifications
        server.subscribe(clientId, `session/${sessionId}`);
        server.subscribe(clientId, 'agent/message');
        server.subscribe(clientId, 'tool/execution');

        // Send initial connection message
        await sseClient.sendNotification({
          type: 'connection',
          clientId,
          sessionId,
          timestamp: new Date(),
          message: 'Connected to ZombieCoder MCP Stream'
        });

        // Set up cleanup
        const keepAliveInterval = setInterval(() => {
          sseClient.sendNotification({
            type: 'ping',
            timestamp: new Date()
          });
        }, 30000); // Keep alive every 30 seconds

        // Handle client disconnect
        request.signal.addEventListener('abort', () => {
          clearInterval(keepAliveInterval);
          server.unregisterClient(clientId);
          sseClient.close();
          console.log(`[v0] SSE client disconnected: ${clientId}`);
        });
      }
    });

    return new NextResponse(readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Powered-By': 'ZombieCoder Hub v2.0',
        'X-MCP-Stream': 'sse'
      }
    });
  } catch (error: any) {
    console.error('[v0] SSE Error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
