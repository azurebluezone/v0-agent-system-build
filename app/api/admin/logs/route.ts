import { NextRequest, NextResponse } from 'next/server';
import { getDbClient } from '@/lib/db/client';

export async function GET(request: NextRequest) {
  try {
    const db = getDbClient();

    const logs = await db.auditLog.findMany({
      select: {
        id: true,
        action: true,
        userId: true,
        resourceType: true,
        status: true,
        timestamp: true,
        details: true,
      },
      orderBy: { timestamp: 'desc' },
      take: 100,
    });

    const formattedLogs = logs.map(l => ({
      id: l.id,
      action: l.action,
      userId: l.userId,
      resource: l.resourceType,
      status: l.status.toLowerCase(),
      timestamp: new Date(l.timestamp).toLocaleString(),
      details: l.details || '',
    }));

    return NextResponse.json(formattedLogs);
  } catch (error) {
    console.error('[v0] Error fetching logs:', error);
    return NextResponse.json(
      { error: 'Failed to fetch logs' },
      { status: 500 }
    );
  }
}
