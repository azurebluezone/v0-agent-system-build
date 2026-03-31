import { NextRequest, NextResponse } from 'next/server';
import { getDbClient } from '@/lib/db/client';

export async function GET(request: NextRequest) {
  try {
    const db = getDbClient();

    const tools = await db.tool.findMany({
      select: {
        id: true,
        name: true,
        description: true,
        isActive: true,
        riskLevel: true,
        updatedAt: true,
        _count: {
          select: { executions: true },
        },
      },
      take: 100,
    });

    const formattedTools = tools.map(t => ({
      id: t.id,
      name: t.name,
      description: t.description,
      status: t.isActive ? 'active' : 'inactive',
      usageCount: t._count.executions,
      lastUsed: t.updatedAt.toLocaleString(),
      riskLevel: t.riskLevel.toLowerCase(),
    }));

    return NextResponse.json(formattedTools);
  } catch (error) {
    console.error('[v0] Error fetching tools:', error);
    return NextResponse.json(
      { error: 'Failed to fetch tools' },
      { status: 500 }
    );
  }
}
