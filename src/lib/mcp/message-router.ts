/**
 * Agent Message Router
 * Routes messages between users, agents, tools, and governance
 * Orchestrates the complete interaction flow
 */

import { getDbClient } from '../db/client';
import { getAgentCore } from '../agent/core';
import { getToolCallingProtocol, ToolCall } from './tools-protocol';
import { getMCPServer } from './server';
import { v4 as uuidv4 } from 'uuid';

export interface UserMessage {
  id: string;
  sessionId: string;
  userId: string;
  content: string;
  timestamp: Date;
}

export interface RouterResponse {
  id: string;
  sessionId: string;
  userId: string;
  agentResponse: string;
  toolCalls: ToolCall[];
  metadata: {
    processingTime: number;
    tokensUsed?: number;
    confidenceScore: number;
  };
  timestamp: Date;
}

export class AgentMessageRouter {
  private pending: Map<string, UserMessage> = new Map();
  private toolProtocol = getToolCallingProtocol();
  private agentCore = getAgentCore();

  /**
   * Route user message through the system
   */
  async routeMessage(message: UserMessage): Promise<RouterResponse> {
    const startTime = Date.now();
    const db = getDbClient();

    try {
      console.log(`[v0] Routing message from ${message.userId} in session ${message.sessionId}`);

      // 1. Store user message in database
      await db.message.create({
        data: {
          id: message.id,
          sessionId: message.sessionId,
          content: message.content,
          role: 'user',
          createdAt: message.timestamp
        }
      });

      // 2. Get agent for session
      const session = await db.session.findUnique({
        where: { id: message.sessionId },
        include: { agent: true }
      });

      if (!session) {
        throw new Error(`Session not found: ${message.sessionId}`);
      }

      // 3. Process through agent core
      const agentResponse = await this.agentCore.processInteraction({
        sessionId: message.sessionId,
        userId: message.userId,
        userMessage: message.content,
        timestamp: message.timestamp
      });

      // 4. Store agent response
      const responseId = uuidv4();
      await db.message.create({
        data: {
          id: responseId,
          sessionId: message.sessionId,
          content: agentResponse.message,
          role: 'assistant',
          createdAt: agentResponse.timestamp
        }
      });

      // 5. Handle tool calls if any
      const toolCalls: ToolCall[] = [];
      if (agentResponse.toolUse) {
        const toolCall: ToolCall = {
          id: uuidv4(),
          toolName: agentResponse.toolUse,
          parameters: {}, // Would be parsed from agent response
          userId: message.userId,
          sessionId: message.sessionId,
          timestamp: new Date()
        };

        toolCalls.push(toolCall);
        
        // Execute tool
        const toolResult = await this.toolProtocol.callTool(toolCall);
        
        // Store tool call record
        await db.toolExecution.create({
          data: {
            id: toolResult.id,
            toolName: toolResult.toolName,
            userId: message.userId,
            sessionId: message.sessionId,
            parameters: JSON.stringify(toolCall.parameters),
            result: JSON.stringify(toolResult.result),
            duration: toolResult.executionTime,
            status: toolResult.success ? 'success' : 'failed',
            createdAt: toolResult.timestamp
          }
        });
      }

      const processingTime = Date.now() - startTime;

      // 6. Prepare response
      const response: RouterResponse = {
        id: uuidv4(),
        sessionId: message.sessionId,
        userId: message.userId,
        agentResponse: agentResponse.message,
        toolCalls,
        metadata: {
          processingTime,
          confidenceScore: agentResponse.confidence
        },
        timestamp: new Date()
      };

      // 7. Broadcast notification via MCP
      const server = getMCPServer();
      server.broadcastNotification(
        {
          method: 'agent/message',
          params: {
            sessionId: message.sessionId,
            userId: message.userId,
            message: agentResponse.message,
            toolCalls: toolCalls.length > 0,
            processingTime
          },
          timestamp: new Date()
        },
        (clientId) => clientId.includes(message.sessionId)
      );

      console.log(`[v0] Message routed successfully (${processingTime}ms)`);

      return response;
    } catch (error: any) {
      const processingTime = Date.now() - startTime;

      console.error(`[v0] Message routing failed: ${error.message}`);

      // Notify error via MCP
      const server = getMCPServer();
      server.broadcastNotification(
        {
          method: 'error',
          params: {
            sessionId: message.sessionId,
            userId: message.userId,
            error: error.message,
            processingTime
          },
          timestamp: new Date()
        },
        (clientId) => clientId.includes(message.sessionId)
      );

      throw error;
    }
  }

  /**
   * Queue message for batch processing
   */
  queueMessage(message: UserMessage) {
    this.pending.set(message.id, message);
  }

  /**
   * Process queued messages
   */
  async processPending(): Promise<RouterResponse[]> {
    const results: RouterResponse[] = [];

    for (const [, message] of this.pending) {
      try {
        const result = await this.routeMessage(message);
        results.push(result);
      } catch (error) {
        console.error(`[v0] Failed to process queued message:`, error);
      }
    }

    this.pending.clear();
    return results;
  }

  /**
   * Get pending message count
   */
  getPendingCount(): number {
    return this.pending.size;
  }
}

// Singleton instance
let instance: AgentMessageRouter | null = null;

export function getMessageRouter(): AgentMessageRouter {
  if (!instance) {
    instance = new AgentMessageRouter();
  }
  return instance;
}
