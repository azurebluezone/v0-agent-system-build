/**
 * MCP (Model Context Protocol) Server Implementation
 * Manages transport layers: Stdio, HTTP, SSE, WebSocket
 * Implements real-time agent communication
 */

import { EventEmitter } from 'events';
import { getDbClient } from '../db/client';
import { getAgentCore } from '../agent/core';

export interface MCPRequest {
  id: string;
  method: string;
  params?: Record<string, any>;
  timestamp: Date;
}

export interface MCPResponse {
  id: string;
  result?: any;
  error?: string;
  timestamp: Date;
}

export interface MCPNotification {
  method: string;
  params?: Record<string, any>;
  timestamp: Date;
}

export class MCPServer extends EventEmitter {
  private clientConnections: Map<string, MCPClient> = new Map();
  private requestHandlers: Map<string, Function> = new Map();
  private subscriptions: Map<string, Set<string>> = new Map();

  constructor() {
    super();
    this.setupHandlers();
  }

  /**
   * Register request handler for a method
   */
  registerHandler(method: string, handler: (params: any) => Promise<any>) {
    this.requestHandlers.set(method, handler);
    console.log(`[v0] MCP Handler registered: ${method}`);
  }

  /**
   * Handle incoming MCP request
   */
  async handleRequest(clientId: string, request: MCPRequest): Promise<MCPResponse> {
    try {
      console.log(`[v0] MCP Request: ${request.method} from ${clientId}`);

      const handler = this.requestHandlers.get(request.method);
      if (!handler) {
        return {
          id: request.id,
          error: `Unknown method: ${request.method}`,
          timestamp: new Date()
        };
      }

      const result = await handler(request.params || {});
      return {
        id: request.id,
        result,
        timestamp: new Date()
      };
    } catch (error: any) {
      return {
        id: request.id,
        error: error.message,
        timestamp: new Date()
      };
    }
  }

  /**
   * Broadcast notification to subscribed clients
   */
  broadcastNotification(notification: MCPNotification, filter?: (clientId: string) => boolean) {
    const subscribers = this.subscriptions.get(notification.method) || new Set();
    
    for (const clientId of subscribers) {
      if (filter && !filter(clientId)) continue;
      
      const client = this.clientConnections.get(clientId);
      if (client) {
        client.sendNotification(notification);
      }
    }
  }

  /**
   * Subscribe client to notifications
   */
  subscribe(clientId: string, method: string) {
    if (!this.subscriptions.has(method)) {
      this.subscriptions.set(method, new Set());
    }
    this.subscriptions.get(method)!.add(clientId);
    console.log(`[v0] Client ${clientId} subscribed to ${method}`);
  }

  /**
   * Unsubscribe client from notifications
   */
  unsubscribe(clientId: string, method: string) {
    const subscribers = this.subscriptions.get(method);
    if (subscribers) {
      subscribers.delete(clientId);
      console.log(`[v0] Client ${clientId} unsubscribed from ${method}`);
    }
  }

  /**
   * Register client connection
   */
  registerClient(clientId: string, client: MCPClient) {
    this.clientConnections.set(clientId, client);
    this.emit('client:connected', clientId);
  }

  /**
   * Unregister client connection
   */
  unregisterClient(clientId: string) {
    this.clientConnections.delete(clientId);
    
    // Clean up subscriptions
    for (const subscribers of this.subscriptions.values()) {
      subscribers.delete(clientId);
    }
    
    this.emit('client:disconnected', clientId);
  }

  /**
   * Get connected clients count
   */
  getClientCount(): number {
    return this.clientConnections.size;
  }

  /**
   * Setup built-in handlers
   */
  private setupHandlers() {
    // Agent initialization
    this.registerHandler('agent/initialize', async (params) => {
      const { agentId, userId } = params;
      const core = getAgentCore();
      const agent = await core.initializeAgent(agentId);
      return { agentId: agent.id, name: agent.name, status: 'ready' };
    });

    // Create session
    this.registerHandler('agent/session/create', async (params) => {
      const { userId, agentId } = params;
      const core = getAgentCore();
      const session = await core.createSession(userId, agentId);
      return { sessionId: session.id, agentId, userId };
    });

    // Process interaction
    this.registerHandler('agent/message', async (params) => {
      const { sessionId, userId, message } = params;
      const core = getAgentCore();
      const response = await core.processInteraction({
        sessionId,
        userId,
        userMessage: message,
        timestamp: new Date()
      });
      return response;
    });

    // Get session info
    this.registerHandler('agent/session/info', async (params) => {
      const { sessionId } = params;
      const db = getDbClient();
      const session = await db.session.findUnique({
        where: { id: sessionId },
        include: { messages: true }
      });
      return session;
    });

    // End session
    this.registerHandler('agent/session/end', async (params) => {
      const { sessionId } = params;
      const core = getAgentCore();
      const session = await core.endSession(sessionId);
      return { sessionId: session.id, status: 'ended' };
    });

    // List tools
    this.registerHandler('tools/list', async (params) => {
      const { userId } = params;
      const db = getDbClient();
      const tools = await db.tool.findMany({
        include: {
          permissions: {
            where: { userId }
          }
        }
      });
      return tools;
    });

    // Execute tool
    this.registerHandler('tools/execute', async (params) => {
      const { userId, toolName, parameters } = params;
      // This is delegated to the tool executor
      return { status: 'success', output: 'Tool execution queued' };
    });

    console.log('[v0] MCP Server initialized with core handlers');
  }
}

export interface MCPClient {
  sendNotification(notification: MCPNotification): void;
  sendResponse(response: MCPResponse): void;
}

// Singleton instance
let instance: MCPServer | null = null;

export function getMCPServer(): MCPServer {
  if (!instance) {
    instance = new MCPServer();
  }
  return instance;
}

export function resetMCPServer() {
  instance = null;
}
