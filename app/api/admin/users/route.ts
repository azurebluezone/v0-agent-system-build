import { NextRequest, NextResponse } from 'next/server';
import { getDbClient } from '@/lib/db/client';

export async function GET(request: NextRequest) {
  try {
    const db = getDbClient();

    const users = await db.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
        lastLogin: true,
      },
      take: 100,
    });

    const formattedUsers = users.map(u => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      status: u.isActive ? 'active' : 'inactive',
      createdAt: u.createdAt.toISOString().split('T')[0],
      lastLogin: u.lastLogin ? new Date(u.lastLogin).toLocaleString() : 'Never',
    }));

    return NextResponse.json(formattedUsers);
  } catch (error) {
    console.error('[v0] Error fetching users:', error);
    return NextResponse.json(
      { error: 'Failed to fetch users' },
      { status: 500 }
    );
  }
}
