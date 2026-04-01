/**
 * MCP Session Management Endpoint
 * Handles session creation, status, and message routing
 * Integrates with message router for real-time updates
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAgentCore } from '@/lib/agent/core';
import { getMessageRouter, UserMessage } from '@/lib/mcp/message-router';
import { validateAuthToken } from '@/lib/api/middleware';
import { getDbClient } from '@/lib/db/client';
import { v4 as uuidv4 } from 'uuid';

export async function POST(request: NextRequest) {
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

    const body = await request.json();
    const action = request.nextUrl.searchParams.get('action');

    if (action === 'create') {
      // Create new session
      const { agentId } = body;
      if (!agentId) {
        return NextResponse.json(
          { error: 'Missing agentId' },
          { status: 400 }
        );
      }

      const core = getAgentCore();
      const session = await core.createSession(auth.userId, agentId);

      return NextResponse.json({
        sessionId: session.id,
        agentId: session.agentId,
        userId: session.userId,
        createdAt: session.createdAt,
        status: 'active'
      }, {
        headers: {
          'X-Powered-By': 'ZombieCoder Hub v2.0'
        }
      });
    }

    if (action === 'message') {
      // Send message to agent in session
      const { sessionId, message } = body;
      if (!sessionId || !message) {
        return NextResponse.json(
          { error: 'Missing sessionId or message' },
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

      // Route message through system
      const router = getMessageRouter();
      const userMessage: UserMessage = {
        id: uuidv4(),
        sessionId,
        userId: auth.userId,
        content: message,
        timestamp: new Date()
      };

      const response = await router.routeMessage(userMessage);

      return NextResponse.json({
        messageId: response.id,
        sessionId: response.sessionId,
        agentResponse: response.agentResponse,
        toolsCalled: response.toolCalls.length > 0,
        metadata: response.metadata,
        timestamp: response.timestamp
      }, {
        headers: {
          'X-Powered-By': 'ZombieCoder Hub v2.0'
        }
      });
    }

    return NextResponse.json(
      { error: 'Unknown action' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('[v0] Session error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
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

    const sessionId = request.nextUrl.searchParams.get('sessionId');
    if (!sessionId) {
      return NextResponse.json(
        { error: 'Missing sessionId' },
        { status: 400 }
      );
    }

    // Get session details
    const db = getDbClient();
    const session = await db.session.findUnique({
      where: { id: sessionId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          take: 50
        },
        agent: true
      }
    });

    if (!session || session.userId !== auth.userId) {
      return NextResponse.json(
        { error: 'Session not found or unauthorized' },
        { status: 403 }
      );
    }

    return NextResponse.json({
      sessionId: session.id,
      agentId: session.agentId,
      agentName: session.agent?.name,
      userId: session.userId,
      status: session.isActive ? 'active' : 'ended',
      messageCount: session.messages.length,
      messages: session.messages.map(m => ({
        id: m.id,
        role: m.role,
        content: m.content,
        timestamp: m.createdAt
      })),
      createdAt: session.createdAt,
      endedAt: session.endedAt
    }, {
      headers: {
        'X-Powered-By': 'ZombieCoder Hub v2.0'
      }
    });
  } catch (error: any) {
    console.error('[v0] Session GET error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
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

    const sessionId = request.nextUrl.searchParams.get('sessionId');
    if (!sessionId) {
      return NextResponse.json(
        { error: 'Missing sessionId' },
        { status: 400 }
      );
    }

    // Validate ownership and end session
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

    const core = getAgentCore();
    const endedSession = await core.endSession(sessionId);

    return NextResponse.json({
      sessionId: endedSession.id,
      status: 'ended',
      endedAt: endedSession.endedAt
    }, {
      headers: {
        'X-Powered-By': 'ZombieCoder Hub v2.0'
      }
    });
  } catch (error: any) {
    console.error('[v0] Session DELETE error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
