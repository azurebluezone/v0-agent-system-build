import { NextRequest, NextResponse } from 'next/server';

// Store settings in memory (in production, use database)
let systemSettings = {
  systemName: 'ZombieCoder Hub v2.0',
  environment: 'production',
  enableLogging: true,
  enableAudit: true,
  maxSessions: 1000,
  sessionTimeout: 3600,
  backupSchedule: 'daily',
};

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(systemSettings);
  } catch (error) {
    console.error('[v0] Error fetching settings:', error);
    return NextResponse.json(
      { error: 'Failed to fetch settings' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const data = await request.json();
    systemSettings = { ...systemSettings, ...data };
    return NextResponse.json({ success: true, settings: systemSettings });
  } catch (error) {
    console.error('[v0] Error saving settings:', error);
    return NextResponse.json(
      { error: 'Failed to save settings' },
      { status: 500 }
    );
  }
}
