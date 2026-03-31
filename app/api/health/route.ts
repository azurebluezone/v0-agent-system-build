import { NextRequest } from 'next/server';
import { checkDatabaseHealth } from '@/src/lib/db/client';
import { success, serverError } from '@/src/lib/api/response';
import { addSecurityHeaders } from '@/src/lib/api/middleware';

interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  version: string;
  services: {
    database: 'up' | 'down';
    api: 'up' | 'down';
  };
  uptime: number;
}

const startTime = Date.now();

export async function GET(request: NextRequest) {
  try {
    // Check database connectivity
    const dbHealthy = await checkDatabaseHealth();

    const status: HealthStatus = {
      status: dbHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      version: '2.0.0',
      services: {
        database: dbHealthy ? 'up' : 'down',
        api: 'up',
      },
      uptime: Math.floor((Date.now() - startTime) / 1000),
    };

    const statusCode = dbHealthy ? 200 : 503;
    const response = addSecurityHeaders(success(status, statusCode));

    return response;
  } catch (err) {
    console.error('[Health] Check failed:', err);
    const status: HealthStatus = {
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      version: '2.0.0',
      services: {
        database: 'down',
        api: 'up',
      },
      uptime: Math.floor((Date.now() - startTime) / 1000),
    };

    return addSecurityHeaders(success(status, 503));
  }
}
