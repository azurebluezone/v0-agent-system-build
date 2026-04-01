/**
 * MCP HTTP Endpoint
 * Implements Model Context Protocol over HTTP
 * Handles request/response for agent communication
 */

import { NextRequest, NextResponse } from 'next/server';
import { getMCPServer, MCPRequest } from '@/lib/mcp/server';
import { validateAuthToken } from '@/lib/api/middleware';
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

    // Validate MCP request structure
    if (!body.method) {
      return NextResponse.json(
        { error: 'Missing method in request' },
        { status: 400 }
      );
    }

    // Create MCP request
    const mcpRequest: MCPRequest = {
      id: body.id || uuidv4(),
      method: body.method,
      params: body.params || {},
      timestamp: new Date()
    };

    // Get MCP server and handle request
    const server = getMCPServer();
    const response = await server.handleRequest(auth.userId, mcpRequest);

    // Add ZombieCoder watermark
    const result = {
      ...response,
      zombiecoder: {
        powered_by: 'ZombieCoder Hub v2.0',
        mcp_version: '1.0',
        server: 'http',
        user_id: auth.userId
      }
    };

    console.log(`[v0] MCP HTTP Response: ${mcpRequest.method} -> ${response.error ? 'error' : 'success'}`);

    return NextResponse.json(result, {
      status: response.error ? 400 : 200,
      headers: {
        'X-Powered-By': 'ZombieCoder Hub v2.0',
        'X-MCP-Version': '1.0',
        'X-Request-ID': mcpRequest.id
      }
    });
  } catch (error: any) {
    console.error('[v0] MCP HTTP Error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  // GET returns server capabilities/status
  try {
    const server = getMCPServer();
    
    return NextResponse.json({
      status: 'ready',
      server: 'ZombieCoder MCP v2.0',
      protocol: 'http',
      connectedClients: server.getClientCount(),
      capabilities: {
        agent: ['initialize', 'session/create', 'session/info', 'session/end', 'message'],
        tools: ['list', 'execute'],
        governance: ['validate', 'policies'],
        notifications: ['message', 'session', 'tool']
      }
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message },
      { status: 500 }
    );
  }
}
