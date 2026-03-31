import { NextRequest, NextResponse } from 'next/server';
import { getDbClient } from '@/lib/db/client';

export async function GET(request: NextRequest) {
  try {
    const db = getDbClient();

    const policies = await db.governancePolicy.findMany({
      select: {
        id: true,
        name: true,
        description: true,
        type: true,
        isActive: true,
        riskScore: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const formattedPolicies = policies.map(p => ({
      id: p.id,
      name: p.name,
      description: p.description,
      type: p.type,
      isActive: p.isActive,
      riskScore: p.riskScore,
      createdAt: p.createdAt.toISOString().split('T')[0],
      updatedAt: p.updatedAt.toISOString().split('T')[0],
    }));

    return NextResponse.json(formattedPolicies);
  } catch (error) {
    console.error('[v0] Error fetching policies:', error);
    return NextResponse.json(
      { error: 'Failed to fetch policies' },
      { status: 500 }
    );
  }
}
