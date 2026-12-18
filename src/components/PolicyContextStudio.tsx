import React, { useEffect, useState } from 'react';
import { Sliders, RefreshCw, Save, ShieldCheck, AlertTriangle } from 'lucide-react';
import type {
  ContextSnapshot,
  NetworkZone,
  PolicyConfig,
  ProfilerMode,
  SelectionDecision,
  SessionizationMode,
  SessionRecord,
} from '../types/deception';

interface PolicyContextStudioProps {
  context: ContextSnapshot;
  policyConfig: PolicyConfig;
  sessions: SessionRecord[];
  onRefresh: () => Promise<void>;
}

export const PolicyContextStudio: React.FC<PolicyContextStudioProps> = ({
  context,
  policyConfig,
  sessions,
  onRefresh,
}) => {
  const [localCtx, setLocalCtx] = useState<ContextSnapshot>(context);
  const [localPolicy, setLocalPolicy] = useState<PolicyConfig>(policyConfig);
  const [previewSessionId, setPreviewSessionId] = useState<string>(
    sessions[0]?.session_id || '',
  );
  const [previewDecision, setPreviewDecision] = useState<SelectionDecision | null>(null);
  const [savingMsg, setSavingMsg] = useState<string | null>(null);

  useEffect(() => {
    setLocalCtx(context);
  }, [context]);

  useEffect(() => {
    setLocalPolicy(policyConfig);
  }, [policyConfig]);

  useEffect(() => {
    if (!previewSessionId && sessions.length) {
      setPreviewSessionId(sessions[0].session_id);
    }
  }, [sessions, previewSessionId]);

  // Run live non-mutating S(h|b,c) preview whenever parameters change
  useEffect(() => {
    if (!sessions.length) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const resp = await fetch('/api/policy/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: previewSessionId || sessions[0].session_id,
            profiler_mode: localPolicy.profiler_mode,
            weights: localPolicy.weights,
            normalize_weights: localPolicy.normalize_weights,
            context: localCtx,
          }),
        });
        const data = await resp.json();
        if (!cancelled && resp.ok) {
          setPreviewDecision(data.decision);
        }
      } catch {
        // Ignore transient preview error
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [localCtx, localPolicy, previewSessionId, sessions]);

  const saveAllSettings = async () => {
    setSavingMsg(null);
    try {
      const [ctxResp, polResp] = await Promise.all([
        fetch('/api/context', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(localCtx),
        }),
        fetch('/api/policy', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(localPolicy),
        }),
      ]);
      if (!ctxResp.ok || !polResp.ok) throw new Error('Failed to save configuration.');
      await onRefresh();
      setSavingMsg('Saved context registry and policy weights to lab state.');
    } catch (err) {
      setSavingMsg(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const runHealthProbes = async () => {
    const resp = await fetch('/api/context/health-probe', { method: 'POST' });
    if (resp.ok) {
      await onRefresh();
      setSavingMsg('Executed decoy health probe timestamps.');
    }
  };

  const toggleDecoyFlag = (id: string, field: 'healthy' | 'allowlisted') => {
    setLocalCtx((prev) => ({
      ...prev,
      decoys: prev.decoys.map((d) => (d.id === id ? { ...d, [field]: !d[field] } : d)),
    }));
  };

  const weightSum =
    localPolicy.weights.w1 +
    localPolicy.weights.w2 +
    localPolicy.weights.w3 +
    localPolicy.weights.w4;

  return (
    <div className="space-y-6">
      {savingMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs font-medium text-emerald-900 flex items-center justify-between">
          <span>{savingMsg}</span>
          <button
            type="button"
            onClick={() => setSavingMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Context Registry */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                01. Context Registry (context.yaml)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Version {localCtx.context_version} · Controls zone, criticality, CPU load, and Scope Gate 5.6.
              </p>
            </div>
            <button
              type="button"
              onClick={saveAllSettings}
              className="px-3.5 py-2 bg-sky-700 hover:bg-sky-800 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              Save Context & Policy
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1.5">
              <span className="font-medium text-slate-700">Network Zone</span>
              <select
                value={localCtx.network_zone}
                onChange={(e) =>
                  setLocalCtx((p) => ({ ...p, network_zone: e.target.value as NetworkZone }))
                }
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
              >
                <option value="dmz">dmz</option>
                <option value="internal">internal</option>
                <option value="research_lab">research_lab</option>
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="font-medium text-slate-700">
                Min Confidence Threshold ({localCtx.min_confidence_threshold.toFixed(2)})
              </span>
              <input
                type="range"
                min={0.2}
                max={0.9}
                step={0.05}
                value={localCtx.min_confidence_threshold}
                onChange={(e) =>
                  setLocalCtx((p) => ({ ...p, min_confidence_threshold: Number(e.target.value) }))
                }
                className="w-full accent-sky-700"
              />
            </label>

            <label className="space-y-1.5">
              <span className="font-medium text-slate-700">
                Asset Criticality ({localCtx.asset_criticality.toFixed(2)})
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={localCtx.asset_criticality}
                onChange={(e) =>
                  setLocalCtx((p) => ({ ...p, asset_criticality: Number(e.target.value) }))
                }
                className="w-full accent-sky-700"
              />
            </label>

            <label className="space-y-1.5">
              <span className="font-medium text-slate-700">
                Alert Severity ({localCtx.current_alert_severity.toFixed(2)})
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={localCtx.current_alert_severity}
                onChange={(e) =>
                  setLocalCtx((p) => ({ ...p, current_alert_severity: Number(e.target.value) }))
                }
                className="w-full accent-sky-700"
              />
            </label>

            <label className="space-y-1.5 sm:col-span-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-700">
                  Host CPU Utilization ({Math.round(localCtx.host_cpu_utilization * 100)}%)
                </span>
                <span className="text-slate-500 font-mono">
                  {localCtx.host_cpu_utilization > 0.85
                    ? 'Over 85% cap (shedding medium/high)'
                    : localCtx.host_cpu_utilization > 0.75
                      ? 'Over 75% cap (shedding high)'
                      : 'Nominal'}
                </span>
              </div>
              <input
                type="range"
                min={0.05}
                max={0.98}
                step={0.01}
                value={localCtx.host_cpu_utilization}
                onChange={(e) =>
                  setLocalCtx((p) => ({ ...p, host_cpu_utilization: Number(e.target.value) }))
                }
                className="w-full accent-sky-700"
              />
            </label>
          </div>

          <div className="pt-2 border-t border-slate-200 space-y-2.5 text-xs">
            <label className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <div>
                <div className="font-medium text-slate-900">
                  Scope Gate 5.6: High-Interaction KVM Approval
                </div>
                <div className="text-slate-500">
                  Keep disabled unless supervisor signs off on isolated KVM containment.
                </div>
              </div>
              <input
                type="checkbox"
                checked={localCtx.high_interaction_approved}
                onChange={(e) =>
                  setLocalCtx((p) => ({ ...p, high_interaction_approved: e.target.checked }))
                }
                className="w-4 h-4 accent-sky-700"
              />
            </label>

            <label className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <div>
                <div className="font-medium text-slate-900">
                  Fault Injection: Simulate Missing Context
                </div>
                <div className="text-slate-500">
                  Forces SAFE_FALLBACK_CONTEXT and routes conservatively to opencanary_low.
                </div>
              </div>
              <input
                type="checkbox"
                checked={localCtx.missing_context}
                onChange={(e) =>
                  setLocalCtx((p) => ({ ...p, missing_context: e.target.checked }))
                }
                className="w-4 h-4 accent-amber-700"
              />
            </label>
          </div>
        </div>

        {/* Selection Weights & Profiler Modes */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              02. Selection Policy Weights & Engine Modes
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Formula: S(h|b,c) = w1·B(h,b) + w2·C(h,c) + w3·T(h) - w4·K(h)
            </p>
          </div>

          <div className="space-y-3 text-xs">
            {(
              [
                ['w1', 'w1 · Behavioural Fit B(h,b)'],
                ['w2', 'w2 · Contextual Relevance C(h,c)'],
                ['w3', 'w3 · Telemetry Value T(h)'],
                ['w4', 'w4 · Cost / Risk Penalty K(h)'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700">{label}</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {localPolicy.weights[key].toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={localPolicy.weights[key]}
                  onChange={(e) =>
                    setLocalPolicy((p) => ({
                      ...p,
                      weights: { ...p.weights, [key]: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-sky-700"
                />
              </div>
            ))}

            <div className="flex items-center justify-between pt-1 text-slate-600">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={localPolicy.normalize_weights}
                  onChange={(e) =>
                    setLocalPolicy((p) => ({ ...p, normalize_weights: e.target.checked }))
                  }
                  className="w-3.5 h-3.5 accent-sky-700"
                />
                <span>Auto-normalize weights to sum to 1.0</span>
              </label>
              <span className="font-mono tabular-nums">Raw sum: {weightSum.toFixed(2)}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-200 text-xs">
            <label className="space-y-1.5">
              <span className="font-medium text-slate-700">Behaviour Profiler Mode</span>
              <select
                value={localPolicy.profiler_mode}
                onChange={(e) =>
                  setLocalPolicy((p) => ({ ...p, profiler_mode: e.target.value as ProfilerMode }))
                }
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
              >
                <option value="rule_engine_v1">Transparent Rules (rule_engine_v1)</option>
                <option value="statistical_scorer_v1">
                  Statistical Log-Odds (statistical_scorer_v1)
                </option>
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="font-medium text-slate-700">Sessionization Mode (§8.2)</span>
              <select
                value={localPolicy.sessionization_mode}
                onChange={(e) =>
                  setLocalPolicy((p) => ({
                    ...p,
                    sessionization_mode: e.target.value as SessionizationMode,
                  }))
                }
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
              >
                <option value="inactivity_timeout">Inactivity Timeout (5 min elapsed)</option>
                <option value="fixed_bucket">Fixed Clock Bucket (Legacy)</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* Decoy Catalogue & Health Probes */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              03. Approved Decoy Catalogue & Health Status
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Toggle health or allowlist state to test safety-precedence gating and failover.
            </p>
          </div>
          <button
            type="button"
            onClick={runHealthProbes}
            className="px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Run Health Probes
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                <th className="py-2.5 px-4">Decoy ID</th>
                <th className="py-2.5 px-4">Name</th>
                <th className="py-2.5 px-4">Tier</th>
                <th className="py-2.5 px-4">Zones & Binding</th>
                <th className="py-2.5 px-4 text-right">Telemetry T(h)</th>
                <th className="py-2.5 px-4 text-right">Cost K(h)</th>
                <th className="py-2.5 px-4 text-center">Allowlisted</th>
                <th className="py-2.5 px-4 text-center">Healthy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {localCtx.decoys.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{d.id}</td>
                  <td className="py-2.5 px-4 text-slate-800">{d.name}</td>
                  <td className="py-2.5 px-4 text-slate-600">{d.tier}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">
                    {d.zones.join(', ')} · {d.port_binding}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {d.telemetry_value.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {d.cost_risk.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    <input
                      type="checkbox"
                      checked={d.allowlisted}
                      onChange={() => toggleDecoyFlag(d.id, 'allowlisted')}
                      className="w-4 h-4 accent-sky-700 cursor-pointer"
                    />
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    <input
                      type="checkbox"
                      checked={d.healthy}
                      onChange={() => toggleDecoyFlag(d.id, 'healthy')}
                      className="w-4 h-4 accent-emerald-700 cursor-pointer"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live What-If S(h|b,c) Simulator */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-sky-700" />
            <h2 className="text-base font-semibold text-slate-900">
              04. Live What-If Policy Simulator (Non-Mutating Preview)
            </h2>
          </div>

          <select
            value={previewSessionId}
            onChange={(e) => setPreviewSessionId(e.target.value)}
            className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-mono text-slate-900 max-w-xs"
          >
            {sessions.map((s) => (
              <option key={s.session_id} value={s.session_id}>
                {s.session_id} ({s.features.primary_service}, {s.event_count} ev)
              </option>
            ))}
          </select>
        </div>

        {previewDecision ? (
          <div className="space-y-4">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-slate-900">
                {previewDecision.fallback_used ? (
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                )}
                <span>{previewDecision.rationale}</span>
              </div>
              <span className="font-mono text-slate-600">
                Winner: {previewDecision.selected_decoy} · {previewDecision.decision_latency_ms} ms
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {previewDecision.candidates_ranked.map((c) => (
                <div
                  key={c.decoy_id}
                  className={`p-3.5 rounded-lg border text-xs ${
                    c.decoy_id === previewDecision.selected_decoy
                      ? 'border-sky-300 bg-sky-50/50'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between font-medium text-slate-900">
                    <span className="font-mono">{c.decoy_id}</span>
                    <span className="font-mono tabular-nums">{c.score.toFixed(4)}</span>
                  </div>
                  <div className="mt-2 font-mono tabular-nums text-slate-600">
                    B={c.breakdown.B} · C={c.breakdown.C} · T={c.breakdown.T} · K=-{c.breakdown.K}
                  </div>
                </div>
              ))}
              {previewDecision.rejected_candidates.map((r) => (
                <div
                  key={r.decoy_id}
                  className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/40 text-xs"
                >
                  <div className="flex items-center justify-between font-medium text-amber-900">
                    <span className="font-mono">{r.decoy_id}</span>
                    <span className="font-mono">{r.gate}</span>
                  </div>
                  <p className="mt-1.5 text-amber-800">{r.reason}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            Ingest or simulate at least one session to preview live policy scoring.
          </p>
        )}
      </div>
    </div>
  );
};
