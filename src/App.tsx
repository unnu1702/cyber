import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Download,
  FileCheck2,
  Menu,
  Play,
  Sliders,
  Terminal,
  X,
} from 'lucide-react';
import type {
  ContextSnapshot,
  DecisionRecord,
  LabStateSummary,
  PolicyConfig,
  QuarantinedRecord,
  SessionRecord,
} from './types/deception';
import { SocOverview } from './components/SocOverview';
import { TrafficProbeLab } from './components/TrafficProbeLab';
import { PolicyContextStudio } from './components/PolicyContextStudio';
import { EvaluationWorkbench } from './components/EvaluationWorkbench';
import { AuditAndArtifacts } from './components/AuditAndArtifacts';

type NavTab = 'overview' | 'traffic' | 'policy' | 'evaluation' | 'audit';

interface OverviewPayload {
  summary: LabStateSummary;
  context: ContextSnapshot;
  policyConfig: PolicyConfig;
  sessions: SessionRecord[];
  decisions: DecisionRecord[];
  quarantined: QuarantinedRecord[];
  sampleJsonl: string;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  breadcrumb: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'SOC Overview', breadcrumb: 'SOC Overview', icon: Activity },
  {
    id: 'traffic',
    label: 'Traffic & Probe Lab',
    breadcrumb: 'Traffic & Probe Lab',
    icon: Terminal,
  },
  { id: 'policy', label: 'Policy & Context', breadcrumb: 'Policy & Context', icon: Sliders },
  {
    id: 'evaluation',
    label: 'Evaluation & Ablation',
    breadcrumb: 'Evaluation & Ablation',
    icon: BarChart3,
  },
  { id: 'audit', label: 'Audit & Artifacts', breadcrumb: 'Audit & Artifacts', icon: FileCheck2 },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningPipeline, setRunningPipeline] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const resp = await fetch('/api/overview');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const payload = (await resp.json()) as OverviewPayload;
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load lab state');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleRunPipeline = async () => {
    setRunningPipeline(true);
    try {
      const resp = await fetch('/api/pipeline/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!resp.ok) throw new Error('Pipeline execution failed');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pipeline error');
    } finally {
      setRunningPipeline(false);
    }
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            AegisDecept Lab
          </a>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-sky-50 text-sky-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-700' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {data && (
          <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-1.5">
            <div className="font-medium text-slate-700">Lab Configuration</div>
            <div className="font-mono tabular-nums">
              Zone: {data.context.network_zone} · Ctx v{data.context.context_version}
            </div>
            <div className="font-mono tabular-nums">
              Mode: {data.policyConfig.execution_mode === 'recommendation_only' ? 'Recommendation' : 'Active Sim'}
            </div>
            <div className="font-mono tabular-nums">
              Scope Gate 5.6: {data.context.high_interaction_approved ? 'Approved' : 'Gated Off'}
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-bold text-slate-900">AegisDecept Lab</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 ${
                      active ? 'bg-sky-50 text-sky-800' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span>Research Lab</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-semibold text-slate-900">{currentNav.breadcrumb}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="/api/audit/export"
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export Audit
            </a>
            <button
              type="button"
              onClick={handleRunPipeline}
              disabled={runningPipeline}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {runningPipeline ? 'Evaluating...' : 'Run Pipeline'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1360px] w-full mx-auto">
          {loading && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse"
                  />
                ))}
              </div>
              <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          )}

          {error && (
            <div className="mb-6 p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center justify-between">
              <span>Error: {error}</span>
              <button
                type="button"
                onClick={loadOverview}
                className="font-medium underline hover:text-rose-950"
              >
                Retry
              </button>
            </div>
          )}

          {!loading && data && (
            <>
              {activeTab === 'overview' && (
                <SocOverview
                  summary={data.summary}
                  decisions={data.decisions}
                  sessions={data.sessions}
                  onRunPipeline={handleRunPipeline}
                  isRunningPipeline={runningPipeline}
                />
              )}

              {activeTab === 'traffic' && (
                <TrafficProbeLab
                  sampleJsonl={data.sampleJsonl}
                  quarantined={data.quarantined}
                  onRefresh={loadOverview}
                />
              )}

              {activeTab === 'policy' && (
                <PolicyContextStudio
                  context={data.context}
                  policyConfig={data.policyConfig}
                  sessions={data.sessions}
                  onRefresh={loadOverview}
                />
              )}

              {activeTab === 'evaluation' && (
                <EvaluationWorkbench policyConfig={data.policyConfig} />
              )}

              {activeTab === 'audit' && (
                <AuditAndArtifacts
                  decisions={data.decisions}
                  quarantined={data.quarantined}
                  initialVerification={data.summary.chain_verification}
                  onRefresh={loadOverview}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
