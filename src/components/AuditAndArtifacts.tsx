import React, { useEffect, useState } from 'react';
import { Lock, CheckCircle2, AlertTriangle, Copy, Download, RotateCcw } from 'lucide-react';
import type {
  AuditChainVerification,
  DecisionRecord,
  QuarantinedRecord,
} from '../types/deception';
import type { PythonArtifactFile } from '../engine/pythonBundle';

interface AuditAndArtifactsProps {
  decisions: DecisionRecord[];
  quarantined: QuarantinedRecord[];
  initialVerification: AuditChainVerification;
  onRefresh: () => Promise<void>;
}

export const AuditAndArtifacts: React.FC<AuditAndArtifactsProps> = ({
  decisions,
  quarantined,
  initialVerification,
  onRefresh,
}) => {
  const [verification, setVerification] = useState<AuditChainVerification>(initialVerification);
  const [verifying, setVerifying] = useState(false);
  const [artifacts, setArtifacts] = useState<PythonArtifactFile[]>([]);
  const [activeArtifactIdx, setActiveArtifactIdx] = useState(0);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    setVerification(initialVerification);
  }, [initialVerification]);

  useEffect(() => {
    fetch('/api/artifacts/python')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.files)) setArtifacts(d.files);
      })
      .catch(() => {});
  }, []);

  const verifyChain = async () => {
    setVerifying(true);
    try {
      const resp = await fetch('/api/audit/verify');
      const data = await resp.json();
      if (resp.ok) setVerification(data);
    } finally {
      setVerifying(false);
    }
  };

  const resetLab = async (mode: 'seed' | 'empty') => {
    setResetting(true);
    try {
      await fetch('/api/lab/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      await onRefresh();
    } finally {
      setResetting(false);
    }
  };

  const copyContent = async (file: PythonArtifactFile) => {
    await navigator.clipboard.writeText(file.content);
    setCopiedPath(file.path);
    setTimeout(() => setCopiedPath(null), 1800);
  };

  const downloadFile = (file: PythonArtifactFile) => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.path.split('/').pop() || 'artifact.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeFile = artifacts[activeArtifactIdx];

  return (
    <div className="space-y-6">
      {/* Hash Chain Verifier & Lab State Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {verification.valid ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-700" />
            )}
            <h2 className="text-base font-semibold text-slate-900">
              01. SHA-256 Hash-Chained Audit Log Integrity (§11.4)
            </h2>
          </div>
          <p className="text-xs text-slate-600 font-mono tabular-nums">
            {verification.valid
              ? `Verified ${verification.total_records} chained record(s) · Zero hash breaks · Checked ${verification.checked_at.slice(0, 19).replace('T', ' ')} UTC`
              : `Hash mismatch detected at index ${verification.broken_at_index} (${verification.broken_decision_id})`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <button
            type="button"
            onClick={verifyChain}
            disabled={verifying}
            className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Lock className="w-3.5 h-3.5" />
            {verifying ? 'Verifying...' : 'Verify Hash Chain'}
          </button>

          <a
            href="/api/audit/export"
            className="px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download audit_decisions.jsonl
          </a>

          <button
            type="button"
            onClick={() => resetLab('seed')}
            disabled={resetting}
            className="px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Demo Seed
          </button>
        </div>
      </div>

      {/* Audit Ledger Preview */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            02. Chained Audit Ledger (Most Recent 12 Records)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                <th className="py-2.5 px-4">Decision ID</th>
                <th className="py-2.5 px-4">Session</th>
                <th className="py-2.5 px-4">Selected Decoy</th>
                <th className="py-2.5 px-4">Prev Hash</th>
                <th className="py-2.5 px-4">Record Hash (SHA-256)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {decisions.slice(0, 12).map((d) => (
                <tr key={d.decision_id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 text-slate-800">{d.decision_id.slice(0, 12)}...</td>
                  <td className="py-2.5 px-4 text-slate-700 max-w-[190px] truncate">
                    {d.session_id}
                  </td>
                  <td className="py-2.5 px-4 font-semibold text-slate-900">{d.selected_decoy}</td>
                  <td className="py-2.5 px-4 text-slate-500">{d.prev_hash.slice(0, 16)}...</td>
                  <td className="py-2.5 px-4 text-sky-800">{d.record_hash.slice(0, 16)}...</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quarantined Malformed Logs */}
      {quarantined.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              03. Quarantined Malformed Input Records ({quarantined.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {quarantined.slice(0, 10).map((q) => (
              <div key={q.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-amber-800">{q.reason}</span>
                  <div className="mt-1 font-mono text-slate-600 break-all">{q.raw_line}</div>
                </div>
                <span className="font-mono text-slate-400 shrink-0">
                  {q.quarantined_at.slice(0, 19).replace('T', ' ')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Improved Python & Docker Lab Artifacts */}
      {artifacts.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                04. Hardened Python & Docker Lab Bundle (Fixes §11.4 Review Findings)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Ready-to-run offline dissertation bundle with fixed LOG_DIR paths, HMAC secret,
                inactivity sessionization, and hash-chained logs.
              </p>
            </div>
            {activeFile && (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => copyContent(activeFile)}
                  className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 text-slate-700 font-medium"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedPath === activeFile.path ? 'Copied' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  onClick={() => downloadFile(activeFile)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 text-white font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download File
                </button>
              </div>
            )}
          </div>

          <div className="px-5 pt-3 border-b border-slate-200 flex items-center gap-1 overflow-x-auto bg-slate-50">
            {artifacts.map((file, idx) => (
              <button
                key={file.path}
                type="button"
                onClick={() => setActiveArtifactIdx(idx)}
                className={`px-3 py-2 text-xs font-mono border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  idx === activeArtifactIdx
                    ? 'border-sky-700 text-sky-800 font-semibold bg-white rounded-t-md'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {file.path}
              </button>
            ))}
          </div>

          {activeFile && (
            <div className="p-5 space-y-3">
              <div className="text-xs text-slate-600">{activeFile.description}</div>
              <pre className="p-4 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
                <code>{activeFile.content}</code>
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
