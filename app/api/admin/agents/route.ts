import { NextRequest, NextResponse } from 'next/server';
import { getDbClient } from '@/lib/db/client';

export async function GET(request: NextRequest) {
  try {
    const db = getDbClient();

    const agents = await db.agent.findMany({
      select: {
        id: true,
        name: true,
        description: true,
        isActive: true,
        version: true,
        updatedAt: true,
        _count: {
          select: { sessions: true },
        },
      },
      take: 100,
    });

    const formattedAgents = agents.map(a => ({
      id: a.id,
      name: a.name,
      description: a.description,
      status: a.isActive ? 'active' : 'inactive',
      version: a.version,
      lastUpdated: a.updatedAt.toISOString().split('T')[0],
      sessionsCount: a._count.sessions,
    }));

    return NextResponse.json(formattedAgents);
  } catch (error) {
    console.error('[v0] Error fetching agents:', error);
    return NextResponse.json(
      { error: 'Failed to fetch agents' },
      { status: 500 }
    );
  }
}
