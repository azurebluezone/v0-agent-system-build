/**
 * TOOL EXECUTION SYSTEM
 * Manages agent tools, validates permissions, and executes operations safely
 * Supports sandboxed execution with governance checks
 */

import { getDbClient } from '../db/client';
import { Tool, ToolExecution } from '@prisma/client';
import { getGovernanceValidator, GovernanceContext } from './governance';

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, any>;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  requiresConfirmation: boolean;
}

export interface ToolExecutionRequest {
  toolId: string;
  toolName: string;
  agentId: string;
  sessionId: string;
  userId: string;
  parameters: Record<string, any>;
  context?: Record<string, any>;
}

export interface ToolExecutionResult {
  executionId: string;
  status: 'SUCCESS' | 'FAILED' | 'PENDING_APPROVAL';
  output?: string;
  error?: string;
  executionTime: number;
  timestamp: Date;
}

export class ToolExecutor {
  private registeredTools: Map<string, ToolDefinition> = new Map();

  constructor() {
    this.initializeDefaultTools();
  }

  /**
   * Initialize default tools
   */
  private initializeDefaultTools(): void {
    this.registerTool({
      name: 'read-file',
      description: 'Read contents of a file',
      parameters: {
        path: { type: 'string', description: 'File path to read' }
      },
      riskLevel: 'LOW',
      requiresConfirmation: false
    });

    this.registerTool({
      name: 'write-file',
      description: 'Write contents to a file',
      parameters: {
        path: { type: 'string', description: 'File path to write' },
        content: { type: 'string', description: 'File content' }
      },
      riskLevel: 'HIGH',
      requiresConfirmation: true
    });

    this.registerTool({
      name: 'execute-command',
      description: 'Execute a shell command',
      parameters: {
        command: { type: 'string', description: 'Command to execute' }
      },
      riskLevel: 'HIGH',
      requiresConfirmation: true
    });

    this.registerTool({
      name: 'search-files',
      description: 'Search for files matching pattern',
      parameters: {
        pattern: { type: 'string', description: 'File search pattern' },
        directory: { type: 'string', description: 'Starting directory' }
      },
      riskLevel: 'LOW',
      requiresConfirmation: false
    });
  }

  /**
   * Register a tool
   */
  registerTool(definition: ToolDefinition): void {
    this.registeredTools.set(definition.name, definition);
    console.log(`[v0] Tool registered: ${definition.name}`);
  }

  /**
   * Check if user has permission to use tool
   */
  async hasToolPermission(userId: string, toolName: string): Promise<boolean> {
    const db = getDbClient();
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { role: true }
    });
    if (!user) return false;

    // Default: admins can execute tools even if ToolPermission rows are not seeded.
    if (user.role === 'ADMIN') return true;

    const permission = await db.toolPermission.findFirst({
      where: {
        role: user.role,
        allowed: true,
        tool: {
          name: toolName
        }
      }
    });

    return Boolean(permission);
  }

  /**
   * Execute tool with governance checks
   */
  async executeTool(request: ToolExecutionRequest): Promise<ToolExecutionResult> {
    const startTime = Date.now();

    try {
      // Check permissions
      const hasPermission = await this.hasToolPermission(request.userId, request.toolName);
      if (!hasPermission) {
        return {
          executionId: `exec_${Date.now()}`,
          status: 'FAILED',
          error: `User does not have permission to use tool: ${request.toolName}`,
          executionTime: Date.now() - startTime,
          timestamp: new Date()
        };
      }

      // Get tool definition
      const toolDef = this.registeredTools.get(request.toolName);
      if (!toolDef) {
        return {
          executionId: `exec_${Date.now()}`,
          status: 'FAILED',
          error: `Tool not found: ${request.toolName}`,
          executionTime: Date.now() - startTime,
          timestamp: new Date()
        };
      }

      // Validate parameters
      const paramValidation = this.validateParameters(request.parameters, toolDef.parameters);
      if (!paramValidation.valid) {
        return {
          executionId: `exec_${Date.now()}`,
          status: 'FAILED',
          error: `Invalid parameters: ${paramValidation.errors.join(', ')}`,
          executionTime: Date.now() - startTime,
          timestamp: new Date()
        };
      }

      // Check governance
      const governor = await getGovernanceValidator();
      const governanceContext: GovernanceContext = {
        userId: request.userId,
        agentId: request.agentId,
        sessionId: request.sessionId,
        operationType: request.toolName === 'write-file' ? 'WRITE' : 'READ',
        targetResource: request.parameters.path || request.toolName,
        riskLevel: toolDef.riskLevel,
        description: `Tool execution: ${request.toolName}`
      };

      const compliance = await governor.validateOperation(governanceContext);

      if (!compliance.approved) {
        return {
          executionId: `exec_${Date.now()}`,
          status: 'PENDING_APPROVAL',
          error: `Governance check failed: ${compliance.policyViolations.join(', ')}`,
          executionTime: Date.now() - startTime,
          timestamp: new Date()
        };
      }

      // Execute tool
      const result = await this.executeToolLogic(request.toolName, request.parameters);

      const db = getDbClient();
      const toolDefForDb = this.registeredTools.get(request.toolName);
      if (!toolDefForDb) {
        return {
          executionId: `exec_${Date.now()}`,
          status: 'FAILED',
          error: `Tool not registered: ${request.toolName}`,
          executionTime: Date.now() - startTime,
          timestamp: new Date()
        };
      }

      // Ensure the Tool row exists. Use toolId (unique) to avoid duplicate-key failures
      // when the DB already contains the same toolId with a different name.
      const tool = await db.tool.upsert({
        where: { toolId: request.toolName },
        update: {
          name: request.toolName,
          description: toolDefForDb.description,
          riskLevel: toolDefForDb.riskLevel,
          requiresConfirmation: toolDefForDb.requiresConfirmation,
          enabled: true,
          schema: JSON.stringify({ type: 'object', properties: toolDefForDb.parameters })
        },
        create: {
          toolId: request.toolName,
          name: request.toolName,
          description: toolDefForDb.description,
          riskLevel: toolDefForDb.riskLevel,
          requiresConfirmation: toolDefForDb.requiresConfirmation,
          enabled: true,
          schema: JSON.stringify({ type: 'object', properties: toolDefForDb.parameters })
        },
        select: { id: true }
      });

      const execution = await db.toolExecution.create({
        data: {
          toolId: tool.id,
          userId: request.userId,
          status: 'success',
          input: JSON.stringify(request.parameters),
          output: result,
          ethicsPassed: true,
          riskScore: 0,
          executionTime: Date.now() - startTime
        }
      });

      return {
        executionId: execution.id,
        status: 'SUCCESS',
        output: result,
        executionTime: Date.now() - startTime,
        timestamp: new Date()
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      try {
        const db = getDbClient();
        const tool = await db.tool.findFirst({
          where: { name: request.toolName },
          select: { id: true }
        });

        if (tool) {
          await db.toolExecution.create({
            data: {
              toolId: tool.id,
              userId: request.userId,
              status: 'error',
              input: JSON.stringify(request.parameters),
              output: null,
              errorMessage,
              ethicsPassed: false,
              riskScore: 0,
              executionTime: Date.now() - startTime
            }
          });
        }
      } catch {
        // best-effort persistence
      }

      return {
        executionId: `exec_${Date.now()}`,
        status: 'FAILED',
        error: errorMessage,
        executionTime: Date.now() - startTime,
        timestamp: new Date()
      };
    }
  }

  /**
   * Execute actual tool logic
   */
  private async executeToolLogic(toolName: string, parameters: Record<string, any>): Promise<string> {
    switch (toolName) {
      case 'read-file':
        return await this.toolReadFile(parameters.path);

      case 'write-file':
        return await this.toolWriteFile(parameters.path, parameters.content);

      case 'search-files':
        return await this.toolSearchFiles(parameters.pattern, parameters.directory);

      case 'execute-command':
        return await this.toolExecuteCommand(parameters.command);

      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }
  }

  /**
   * Read file tool
   */
  private async toolReadFile(path: string): Promise<string> {
    // This is a placeholder - real implementation would use fs module
    return `[PLACEHOLDER] Would read file: ${path}`;
  }

  /**
   * Write file tool
   */
  private async toolWriteFile(path: string, content: string): Promise<string> {
    // This is a placeholder - real implementation would use fs module
    return `[PLACEHOLDER] Would write ${content.length} bytes to: ${path}`;
  }

  /**
   * Search files tool
   */
  private async toolSearchFiles(pattern: string, directory: string): Promise<string> {
    // This is a placeholder - real implementation would use glob
    return `[PLACEHOLDER] Would search for ${pattern} in ${directory}`;
  }

  /**
   * Execute command tool
   */
  private async toolExecuteCommand(command: string): Promise<string> {
    // This is a placeholder - real implementation would execute safely
    return `[PLACEHOLDER] Would execute: ${command}`;
  }

  /**
   * Validate parameters
   */
  private validateParameters(
    parameters: Record<string, any>,
    schema: Record<string, any>
  ): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    for (const [key, paramSchema] of Object.entries(schema)) {
      if (!(key in parameters)) {
        errors.push(`Missing required parameter: ${key}`);
      }
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Get available tools for user
   */
  async getAvailableTools(userId: string): Promise<ToolDefinition[]> {
    const db = getDbClient();
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { role: true }
    });
    if (!user) return [];

    const permissions = await db.toolPermission.findMany({
      where: {
        role: user.role,
        allowed: true
      },
      include: {
        tool: true
      }
    });

    return permissions
      .map(p => this.registeredTools.get(p.tool.name))
      .filter((t): t is ToolDefinition => t !== undefined);
  }

  /**
   * Get tool statistics
   */
  async getToolStats(toolId: string): Promise<Record<string, any>> {
    const db = getDbClient();
    const executions = await db.toolExecution.findMany({
      where: { toolId }
    });

    const totalExecutions = executions.length;
    const successfulExecutions = executions.filter(e => e.status === 'success').length;
    const failedExecutions = executions.filter(e => e.status === 'error').length;
    const averageExecutionTime =
      executions.length > 0
        ? executions.reduce((sum, e) => sum + (e.executionTime || 0), 0) / executions.length
        : 0;

    return {
      toolId,
      totalExecutions,
      successfulExecutions,
      failedExecutions,
      successRate: totalExecutions > 0 ? (successfulExecutions / totalExecutions) * 100 : 0,
      averageExecutionTime
    };
  }
}

// ============================================================================
// SINGLETON INSTANCE
// ============================================================================

let executorInstance: ToolExecutor | null = null;

export function getToolExecutor(): ToolExecutor {
  if (!executorInstance) {
    executorInstance = new ToolExecutor();
  }
  return executorInstance;
}
