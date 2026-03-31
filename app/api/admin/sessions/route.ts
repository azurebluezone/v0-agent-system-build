import { NextRequest, NextResponse } from 'next/server';
import { getDbClient } from '@/lib/db/client';

export async function GET(request: NextRequest) {
  try {
    const db = getDbClient();

    const sessions = await db.session.findMany({
      select: {
        id: true,
        userId: true,
        agentId: true,
        startedAt: true,
        endedAt: true,
        _count: {
          select: { messages: true },
        },
      },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });

    const formattedSessions = sessions.map(s => {
      const duration = s.endedAt
        ? Math.floor((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 1000)
        : Math.floor((Date.now() - new Date(s.startedAt).getTime()) / 1000);

      const hours = Math.floor(duration / 3600);
      const minutes = Math.floor((duration % 3600) / 60);
      const durationStr = `${hours}h ${minutes}m`;

      return {
        id: s.id,
        userId: s.userId,
        agentId: s.agentId,
        status: s.endedAt ? 'inactive' : 'active',
        duration: durationStr,
        startedAt: new Date(s.startedAt).toLocaleString(),
        messageCount: s._count.messages,
      };
    });

    return NextResponse.json(formattedSessions);
  } catch (error) {
    console.error('[v0] Error fetching sessions:', error);
    return NextResponse.json(
      { error: 'Failed to fetch sessions' },
      { status: 500 }
    );
  }
}
