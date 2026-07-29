'use client';

import { useEffect, useState } from 'react';
import { Users, Zap, Clock, Activity, AlertCircle, TrendingUp } from 'lucide-react';
import { MetricCard } from './components/MetricCard';
import { Header } from './components/Header';

interface DashboardMetrics {
  totalUsers: number;
  activeAgents: number;
  activeSessions: number;
  systemHealth: number;
  tasksCompleted: number;
  errorRate: number;
}

export default function AdminDashboard() {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Fetch dashboard metrics
    const fetchMetrics = async () => {
      try {
        const response = await fetch('/api/admin/metrics');
        if (response.ok) {
          const data = await response.json();
          setMetrics(data);
        }
      } catch (error) {
        console.error('Failed to fetch metrics:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchMetrics();
  }, []);

  const mockMetrics: DashboardMetrics = {
    totalUsers: 24,
    activeAgents: 8,
    activeSessions: 15,
    systemHealth: 98,
    tasksCompleted: 342,
    errorRate: 0.2,
  };

  const displayMetrics = metrics || mockMetrics;

  return (
    <>
      <Header title="Dashboard" subtitle="System overview and key metrics" />
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <MetricCard
          label="Total Users"
          value={displayMetrics.totalUsers}
          icon={<Users className="w-6 h-6" />}
          color="blue"
          trend={5}
          trendLabel="+5% this month"
        />
        
        <MetricCard
          label="Active Agents"
          value={displayMetrics.activeAgents}
          icon={<Zap className="w-6 h-6" />}
          color="green"
          trend={2}
          trendLabel="+2 this week"
        />
        
        <MetricCard
          label="Active Sessions"
          value={displayMetrics.activeSessions}
          icon={<Clock className="w-6 h-6" />}
          color="purple"
          trend={12}
          trendLabel="+12 today"
        />
        
        <MetricCard
          label="System Health"
          value={`${displayMetrics.systemHealth}%`}
          icon={<Activity className="w-6 h-6" />}
          color="green"
          trend={1}
          trendLabel="Up 1% this week"
        />
        
        <MetricCard
          label="Tasks Completed"
          value={displayMetrics.tasksCompleted}
          icon={<TrendingUp className="w-6 h-6" />}
          color="orange"
          trend={18}
          trendLabel="+18% this month"
        />
        
        <MetricCard
          label="Error Rate"
          value={`${displayMetrics.errorRate}%`}
          icon={<AlertCircle className="w-6 h-6" />}
          color="red"
          trend={-0.1}
          trendLabel="-0.1% this week"
        />
      </div>

      {/* Recent Activity Section */}
      <div className="mt-8 rounded-lg border border-border bg-card p-6">
        <h2 className="text-xl font-bold text-foreground mb-4">Recent Activity</h2>
        <div className="space-y-3">
          {[
            { time: '2 hours ago', action: 'User registration', status: 'success' },
            { time: '4 hours ago', action: 'Agent deployed', status: 'success' },
            { time: '6 hours ago', action: 'System backup completed', status: 'success' },
            { time: '1 day ago', action: 'Governance policy updated', status: 'info' },
          ].map((item, idx) => (
            <div key={idx} className="flex items-center justify-between py-2 border-b border-border last:border-0">
              <div>
                <p className="text-sm font-medium text-foreground">{item.action}</p>
                <p className="text-xs text-muted-foreground">{item.time}</p>
              </div>
              <span className={`inline-block w-2 h-2 rounded-full ${
                item.status === 'success' ? 'bg-green-500' : 'bg-blue-500'
              }`} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
