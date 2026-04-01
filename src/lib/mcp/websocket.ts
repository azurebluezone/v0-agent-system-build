/**
 * WebSocket MCP Transport
 * Provides bi-directional real-time communication
 * Used by client SDKs for agent interaction
 */

import { getMCPServer, MCPRequest, MCPResponse, MCPNotification, MCPClient } from './server';
import { v4 as uuidv4 } from 'uuid';

export interface WebSocketMessage {
  type: 'request' | 'response' | 'notification' | 'subscribe' | 'unsubscribe';
  id?: string;
  method?: string;
  params?: any;
  result?: any;
  error?: string;
  timestamp: Date;
}

export class MCPWebSocketClient implements MCPClient {
  private clientId: string;
  private userId: string;
  private sessionId: string;
  private ws: WebSocket | null = null;
  private messageQueue: WebSocketMessage[] = [];
  private pendingRequests: Map<string, (response: MCPResponse) => void> = new Map();

  constructor(userId: string, sessionId: string) {
    this.clientId = `ws-${uuidv4()}`;
    this.userId = userId;
    this.sessionId = sessionId;
  }

  /**
   * Connect to MCP WebSocket server
   */
  async connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.ws = new WebSocket(url);

        this.ws.onopen = () => {
          console.log(`[v0] WebSocket connected: ${this.clientId}`);
          
          // Register with MCP server
          const server = getMCPServer();
          server.registerClient(this.clientId, this);

          // Send queued messages
          this.flushQueue();
          resolve();
        };

        this.ws.onmessage = (event) => {
          this.handleMessage(JSON.parse(event.data));
        };

        this.ws.onerror = (error) => {
          console.error('[v0] WebSocket error:', error);
          reject(error);
        };

        this.ws.onclose = () => {
          console.log(`[v0] WebSocket disconnected: ${this.clientId}`);
          const server = getMCPServer();
          server.unregisterClient(this.clientId);
        };
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Send MCP request
   */
  async request(method: string, params?: any): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = uuidv4();
      const message: WebSocketMessage = {
        type: 'request',
        id,
        method,
        params: params || {},
        timestamp: new Date()
      };

      // Set up response handler
      this.pendingRequests.set(id, (response: MCPResponse) => {
        if (response.error) {
          reject(new Error(response.error));
        } else {
          resolve(response.result);
        }
      });

      // Send or queue message
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(message));
      } else {
        this.messageQueue.push(message);
      }

      // Timeout after 30 seconds
      setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`Request timeout: ${method}`));
        }
      }, 30000);
    });
  }

  /**
   * Subscribe to notifications
   */
  subscribe(method: string) {
    const message: WebSocketMessage = {
      type: 'subscribe',
      method,
      timestamp: new Date()
    };

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    } else {
      this.messageQueue.push(message);
    }
  }

  /**
   * Unsubscribe from notifications
   */
  unsubscribe(method: string) {
    const message: WebSocketMessage = {
      type: 'unsubscribe',
      method,
      timestamp: new Date()
    };

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  /**
   * Handle incoming message
   */
  private handleMessage(message: WebSocketMessage) {
    switch (message.type) {
      case 'response':
        if (message.id) {
          const handler = this.pendingRequests.get(message.id);
          if (handler) {
            handler({
              id: message.id,
              result: message.result,
              error: message.error,
              timestamp: new Date()
            });
            this.pendingRequests.delete(message.id);
          }
        }
        break;

      case 'notification':
        this.emit('notification', message);
        break;
    }
  }

  /**
   * Send notification to client
   */
  sendNotification(notification: MCPNotification): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const message: WebSocketMessage = {
        type: 'notification',
        method: notification.method,
        params: notification.params,
        timestamp: notification.timestamp
      };
      this.ws.send(JSON.stringify(message));
    }
  }

  /**
   * Send response to client
   */
  sendResponse(response: MCPResponse): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const message: WebSocketMessage = {
        type: 'response',
        id: response.id,
        result: response.result,
        error: response.error,
        timestamp: response.timestamp
      };
      this.ws.send(JSON.stringify(message));
    }
  }

  /**
   * Flush queued messages
   */
  private flushQueue() {
    while (this.messageQueue.length > 0 && this.ws && this.ws.readyState === WebSocket.OPEN) {
      const message = this.messageQueue.shift();
      if (message) {
        this.ws.send(JSON.stringify(message));
      }
    }
  }

  /**
   * Disconnect from server
   */
  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  /**
   * Event emitter mock
   */
  private handlers: Map<string, Function[]> = new Map();

  emit(event: string, ...args: any[]) {
    const handlers = this.handlers.get(event) || [];
    handlers.forEach(handler => handler(...args));
  }

  on(event: string, handler: Function) {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, []);
    }
    this.handlers.get(event)!.push(handler);
  }
}

// Factory function for creating WebSocket clients
export async function createWebSocketClient(
  userId: string,
  sessionId: string,
  url: string
): Promise<MCPWebSocketClient> {
  const client = new MCPWebSocketClient(userId, sessionId);
  await client.connect(url);
  return client;
}
