/**
 * Tool Calling Protocol Implementation
 * Handles tool registration, validation, and safe execution
 * Integrates with governance for risk management
 */

import { getDbClient } from '../db/client';
import { getGovernanceValidator, GovernanceContext } from '../agent/governance';
import { getToolExecutor } from '../agent/tools';
import { getMCPServer } from './server';
import { v4 as uuidv4 } from 'uuid';

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: string;
    properties: Record<string, any>;
    required?: string[];
  };
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  requiresApproval: boolean;
}

export interface ToolCall {
  id: string;
  toolName: string;
  parameters: Record<string, any>;
  userId: string;
  sessionId: string;
  timestamp: Date;
}

export interface ToolCallResult {
  id: string;
  toolName: string;
  success: boolean;
  result?: any;
  error?: string;
  executionTime: number;
  timestamp: Date;
}

export class ToolCallingProtocol {
  private tools: Map<string, ToolDefinition> = new Map();
  private executor = getToolExecutor();
  private governance = getGovernanceValidator();

  /**
   * Register a tool for calling
   */
  async registerTool(tool: ToolDefinition) {
    this.tools.set(tool.name, tool);
    
    // Persist to database
    const db = getDbClient();
    await db.tool.upsert({
      where: { name: tool.name },
      create: {
        name: tool.name,
        description: tool.description,
        schema: JSON.stringify(tool.inputSchema),
        riskLevel: tool.riskLevel,
        requiresApproval: tool.requiresApproval,
        isActive: true
      },
      update: {
        description: tool.description,
        schema: JSON.stringify(tool.inputSchema),
        riskLevel: tool.riskLevel,
        requiresApproval: tool.requiresApproval
      }
    });

    console.log(`[v0] Tool registered: ${tool.name} (${tool.riskLevel} risk)`);
  }

  /**
   * Get available tools for user
   */
  async getAvailableTools(userId: string): Promise<ToolDefinition[]> {
    const db = getDbClient();
    const permissions = await db.toolPermission.findMany({
      where: { userId, isGranted: true },
      include: { tool: true }
    });

    return permissions
      .filter(p => p.tool.isActive)
      .map(p => ({
        name: p.tool.name,
        description: p.tool.description,
        inputSchema: JSON.parse(p.tool.schema),
        riskLevel: p.tool.riskLevel as any,
        requiresApproval: p.tool.requiresApproval
      }));
  }

  /**
   * Validate tool call parameters
   */
  private validateParameters(tool: ToolDefinition, params: Record<string, any>): boolean {
    const schema = tool.inputSchema;
    const required = schema.required || [];

    // Check required fields
    for (const field of required) {
      if (!(field in params)) {
        return false;
      }
    }

    // Validate types
    for (const [key, value] of Object.entries(params)) {
      if (!schema.properties[key]) {
        return false;
      }

      const propSchema = schema.properties[key];
      const actualType = Array.isArray(value) ? 'array' : typeof value;
      
      if (propSchema.type && propSchema.type !== actualType) {
        return false;
      }
    }

    return true;
  }

  /**
   * Call a tool with governance validation
   */
  async callTool(call: ToolCall): Promise<ToolCallResult> {
    const startTime = Date.now();

    try {
      console.log(`[v0] Tool call initiated: ${call.toolName} by ${call.userId}`);

      // Check tool exists
      const tool = this.tools.get(call.toolName);
      if (!tool) {
        throw new Error(`Tool not found: ${call.toolName}`);
      }

      // Validate parameters
      if (!this.validateParameters(tool, call.parameters)) {
        throw new Error(`Invalid parameters for tool ${call.toolName}`);
      }

      // Check user permission
      const hasPermission = await this.executor.hasToolPermission(
        call.userId,
        call.toolName
      );
      if (!hasPermission) {
        throw new Error(`User does not have permission to use tool: ${call.toolName}`);
      }

      // Run governance validation
      const govContext: GovernanceContext = {
        operation: `tool:${call.toolName}`,
        userId: call.userId,
        sessionId: call.sessionId,
        severity: tool.riskLevel === 'critical' ? 'critical' : 'normal',
        parameters: call.parameters
      };

      const govDecision = await this.governance.validateOperation(govContext);
      if (!govDecision.approved) {
        throw new Error(`Governance rejected operation: ${govDecision.reason}`);
      }

      // Execute tool
      const result = await this.executor.executeTool(
        call.toolName,
        call.parameters,
        call.userId,
        call.sessionId
      );

      const executionTime = Date.now() - startTime;

      // Record successful execution
      const db = getDbClient();
      await db.toolExecution.create({
        data: {
          id: uuidv4(),
          toolName: call.toolName,
          userId: call.userId,
          sessionId: call.sessionId,
          parameters: JSON.stringify(call.parameters),
          result: JSON.stringify(result),
          duration: executionTime,
          status: 'success',
          createdAt: new Date()
        }
      });

      // Notify via MCP
      const server = getMCPServer();
      server.broadcastNotification({
        method: 'tool/executed',
        params: {
          toolName: call.toolName,
          userId: call.userId,
          sessionId: call.sessionId,
          success: true
        },
        timestamp: new Date()
      });

      console.log(`[v0] Tool executed successfully: ${call.toolName} (${executionTime}ms)`);

      return {
        id: call.id,
        toolName: call.toolName,
        success: true,
        result,
        executionTime,
        timestamp: new Date()
      };
    } catch (error: any) {
      const executionTime = Date.now() - startTime;

      // Record failed execution
      const db = getDbClient();
      await db.toolExecution.create({
        data: {
          id: uuidv4(),
          toolName: call.toolName,
          userId: call.userId,
          sessionId: call.sessionId,
          parameters: JSON.stringify(call.parameters),
          result: JSON.stringify({ error: error.message }),
          duration: executionTime,
          status: 'failed',
          createdAt: new Date()
        }
      });

      // Notify via MCP
      const server = getMCPServer();
      server.broadcastNotification({
        method: 'tool/failed',
        params: {
          toolName: call.toolName,
          userId: call.userId,
          sessionId: call.sessionId,
          error: error.message
        },
        timestamp: new Date()
      });

      console.error(`[v0] Tool execution failed: ${call.toolName} - ${error.message}`);

      return {
        id: call.id,
        toolName: call.toolName,
        success: false,
        error: error.message,
        executionTime,
        timestamp: new Date()
      };
    }
  }
}

// Singleton instance
let instance: ToolCallingProtocol | null = null;

export function getToolCallingProtocol(): ToolCallingProtocol {
  if (!instance) {
    instance = new ToolCallingProtocol();
  }
  return instance;
}
