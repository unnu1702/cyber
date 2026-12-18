import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import type {
  ContextSnapshot,
  DecisionRecord,
  LabStateSummary,
  NormalizedEvent,
  PolicyConfig,
  QuarantinedRecord,
} from './src/types/deception.ts';
import { createChainedDecisionRecord, verifyAuditChain } from './src/engine/auditLogger.ts';
import { profileBehaviour } from './src/engine/behaviourProfiler.ts';
import { createDefaultContext } from './src/engine/contextRegistry.ts';
import { evaluationToCsv, runEvaluationSuite } from './src/engine/evaluator.ts';
import { ingestJsonlBatch, normalizeRawLogObject } from './src/engine/eventCollector.ts';
import { PYTHON_LAB_ARTIFACTS } from './src/engine/pythonBundle.ts';
import { normalizeWeights, selectHoneypot } from './src/engine/selectionPolicy.ts';
import { buildSessions } from './src/engine/sessionManager.ts';
import {
  generateSyntheticEvents,
  SAMPLE_RAW_JSONL_BATCH,
  type SyntheticStagePreset,
} from './src/engine/syntheticGenerator.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LOGS_DIR = path.resolve(process.cwd(), 'logs');
const STATE_FILE = path.join(DATA_DIR, 'lab_state.json');
const AUDIT_LOG_FILE = path.join(LOGS_DIR, 'audit_decisions.jsonl');

interface PersistedLabState {
  events: NormalizedEvent[];
  quarantined: QuarantinedRecord[];
  duplicateCount: number;
  context: ContextSnapshot;
  policyConfig: PolicyConfig;
  decisions: DecisionRecord[];
}

function createInitialPolicyConfig(): PolicyConfig {
  return {
    weights: { w1: 0.4, w2: 0.3, w3: 0.2, w4: 0.1 },
    normalize_weights: true,
    execution_mode: 'recommendation_only',
    profiler_mode: 'rule_engine_v1',
    sessionization_mode: 'inactivity_timeout',
    inactivity_timeout_minutes: 5,
  };
}

function seedLabState(): PersistedLabState {
  const now = Date.now();
  const events: NormalizedEvent[] = [
    ...generateSyntheticEvents('reconnaissance', '127.0.0.11', now - 18 * 60 * 1000),
    ...generateSyntheticEvents('credential_probing', '127.0.0.12', now - 12 * 60 * 1000),
    ...generateSyntheticEvents('exploitation', '127.0.0.13', now - 7 * 60 * 1000),
    ...generateSyntheticEvents('post_compromise', '127.0.0.14', now - 3 * 60 * 1000),
    ...generateSyntheticEvents('benign', '127.0.0.15', now - 60 * 1000),
  ];

  const context = createDefaultContext();
  const policyConfig = createInitialPolicyConfig();
  const sessions = buildSessions(
    events,
    policyConfig.sessionization_mode,
    policyConfig.inactivity_timeout_minutes,
  );

  const decisions: DecisionRecord[] = [];
  for (const sess of [...sessions].reverse()) {
    const profile = profileBehaviour(sess.features, policyConfig.profiler_mode);
    const decision = selectHoneypot(profile, context, {
      weights: policyConfig.weights,
      normalize: policyConfig.normalize_weights,
      executionMode: policyConfig.execution_mode,
    });
    const record = createChainedDecisionRecord(
      sess.session_id,
      decision,
      decisions[decisions.length - 1],
    );
    decisions.push(record);
  }

  return {
    events,
    quarantined: [],
    duplicateCount: 0,
    context,
    policyConfig,
    decisions,
  };
}

function saveStateToDisk(state: PersistedLabState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  const jsonl = state.decisions.map((d) => JSON.stringify(d)).join('\n');
  fs.writeFileSync(AUDIT_LOG_FILE, jsonl ? `${jsonl}\n` : '', 'utf-8');
}

function loadStateFromDisk(): PersistedLabState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedLabState;
      if (parsed && Array.isArray(parsed.events) && parsed.context && parsed.policyConfig) {
        return parsed;
      }
    }
  } catch {
    // Re-seed if persisted file is corrupted
  }
  const seeded = seedLabState();
  saveStateToDisk(seeded);
  return seeded;
}

let labState: PersistedLabState = loadStateFromDisk();

function getSessions() {
  return buildSessions(
    labState.events,
    labState.policyConfig.sessionization_mode,
    labState.policyConfig.inactivity_timeout_minutes,
  );
}

function computeOverview(): LabStateSummary {
  const sessions = getSessions();
  const decisions = labState.decisions;
  const avgLatency = decisions.length
    ? Number(
        (
          decisions.reduce((acc, d) => acc + d.decision_latency_ms, 0) /
          decisions.length
        ).toFixed(3),
      )
    : 0;
  const missingFallbacks = decisions.filter((d) => d.missing_context || d.fallback_used).length;
  const chainVerification = verifyAuditChain(decisions);

  return {
    total_events: labState.events.length,
    total_sessions: sessions.length,
    total_decisions: decisions.length,
    quarantined_count: labState.quarantined.length,
    duplicate_count: labState.duplicateCount,
    avg_latency_ms: avgLatency,
    missing_context_fallbacks: missingFallbacks,
    containment_violations: 0,
    chain_verification: chainVerification,
  };
}

function runPipelineForSessions(targetSessionIds?: Set<string>): DecisionRecord[] {
  const sessions = getSessions();
  const toEvaluate = targetSessionIds
    ? sessions.filter((s) => targetSessionIds.has(s.session_id))
    : sessions;

  const newRecords: DecisionRecord[] = [];
  for (const sess of [...toEvaluate].reverse()) {
    const profile = profileBehaviour(sess.features, labState.policyConfig.profiler_mode);
    const decision = selectHoneypot(profile, labState.context, {
      weights: labState.policyConfig.weights,
      normalize: labState.policyConfig.normalize_weights,
      executionMode: labState.policyConfig.execution_mode,
    });
    const prev = labState.decisions[labState.decisions.length - 1];
    const record = createChainedDecisionRecord(sess.session_id, decision, prev);
    labState.decisions.push(record);
    newRecords.push(record);
  }
  saveStateToDisk(labState);
  return newRecords;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // 1. Overview & Live State
  app.get('/api/overview', (_req, res) => {
    const sessions = getSessions();
    res.json({
      summary: computeOverview(),
      context: labState.context,
      policyConfig: labState.policyConfig,
      sessions,
      decisions: [...labState.decisions].reverse(),
      quarantined: [...labState.quarantined].reverse(),
      sampleJsonl: SAMPLE_RAW_JSONL_BATCH,
    });
  });

  // 2. Simulate Synthetic Stage (1-5 or ambiguous) & run pipeline on new session
  app.post('/api/probes/simulate', (req, res) => {
    const preset = String(req.body?.preset || 'reconnaissance') as SyntheticStagePreset;
    const validPresets: SyntheticStagePreset[] = [
      'reconnaissance',
      'credential_probing',
      'exploitation',
      'post_compromise',
      'benign',
      'ambiguous',
    ];
    if (!validPresets.includes(preset)) {
      res.status(400).json({ error: 'Invalid synthetic probe preset.' });
      return;
    }

    const sourceIp =
      typeof req.body?.sourceIp === 'string' && req.body.sourceIp.trim()
        ? req.body.sourceIp.trim().slice(0, 45)
        : `127.0.0.${Math.floor(Math.random() * 200) + 20}`;

    const generated = generateSyntheticEvents(preset, sourceIp, Date.now());
    const existingIds = new Set(labState.events.map((e) => e.event_id));
    const accepted = generated.filter((ev) => !existingIds.has(ev.event_id));
    labState.events.push(...accepted);

    // Find newly touched session(s) for this pseudonym
    const touchedPseudonyms = new Set(accepted.map((a) => a.source_pseudonym));
    const sessions = getSessions();
    const touchedIds = new Set(
      sessions.filter((s) => touchedPseudonyms.has(s.source_pseudonym)).map((s) => s.session_id),
    );
    const createdDecisions = runPipelineForSessions(touchedIds);

    res.json({
      accepted_count: accepted.length,
      decisions_logged: createdDecisions.length,
      latest_decision: createdDecisions[createdDecisions.length - 1] || null,
    });
  });

  // 3. Custom Single Probe Builder
  app.post('/api/probes/custom', (req, res) => {
    const body = req.body || {};
    const rawPayload: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      source_ip: typeof body.source_ip === 'string' ? body.source_ip.slice(0, 45) : '127.0.0.99',
      target_service: typeof body.target_service === 'string' ? body.target_service : 'http_api',
      event_type: typeof body.event_type === 'string' ? body.event_type : 'http_request',
      path: typeof body.path === 'string' ? body.path : '/',
      query: typeof body.payload === 'string' ? body.payload : '',
      auth_outcome: body.auth_outcome === 'failed' || body.auth_outcome === 'success' ? body.auth_outcome : 'none',
      command_family: typeof body.command_family === 'string' ? body.command_family : 'none',
      input: typeof body.command_input === 'string' ? body.command_input : '',
      eventid: body.target_service === 'ssh'
        ? (body.auth_outcome === 'failed'
            ? 'cowrie.login.failed'
            : body.command_input
              ? 'cowrie.command.input'
              : 'cowrie.session.connect')
        : undefined,
    };

    const sourceFormat = body.target_service === 'ssh' ? 'cowrie' : 'vuln_api';
    const normalized = normalizeRawLogObject(rawPayload, sourceFormat);
    if (!normalized.ok) {
      res.status(400).json({ error: normalized.reason });
      return;
    }

    const repeatCount = Math.max(1, Math.min(20, Number(body.repeatCount || 1)));
    const addedEvents: NormalizedEvent[] = [];
    for (let i = 0; i < repeatCount; i += 1) {
      const ev = {
        ...normalized.event,
        event_id: crypto.randomUUID(),
        event_time: new Date(Date.now() + i * 1500).toISOString(),
      };
      addedEvents.push(ev);
    }

    labState.events.push(...addedEvents);
    const pseudo = normalized.event.source_pseudonym;
    const sessions = getSessions();
    const targetIds = new Set(
      sessions.filter((s) => s.source_pseudonym === pseudo).map((s) => s.session_id),
    );
    const createdDecisions = runPipelineForSessions(targetIds);

    res.json({
      accepted_count: addedEvents.length,
      latest_decision: createdDecisions[createdDecisions.length - 1] || null,
    });
  });

  // 4. Raw JSONL Log Ingestion (tests parser, deduplication & quarantine)
  app.post('/api/events/ingest', (req, res) => {
    const jsonl = typeof req.body?.jsonl === 'string' ? req.body.jsonl : '';
    const sourceType = (req.body?.sourceType || 'auto') as 'vuln_api' | 'cowrie' | 'opencanary' | 'auto';
    if (!jsonl.trim()) {
      res.status(400).json({ error: 'Provide one or more JSONL lines to ingest.' });
      return;
    }

    const existingIds = new Set(labState.events.map((e) => e.event_id));
    const result = ingestJsonlBatch(jsonl, sourceType, existingIds);
    labState.events.push(...result.accepted);
    labState.quarantined.push(...result.quarantined);
    labState.duplicateCount += result.duplicatesSkipped;

    const touchedPseudonyms = new Set(result.accepted.map((a) => a.source_pseudonym));
    const sessions = getSessions();
    const targetIds = new Set(
      sessions.filter((s) => touchedPseudonyms.has(s.source_pseudonym)).map((s) => s.session_id),
    );
    const createdDecisions = targetIds.size ? runPipelineForSessions(targetIds) : [];
    saveStateToDisk(labState);

    res.json({
      accepted_count: result.accepted.length,
      quarantined_count: result.quarantined.length,
      duplicates_skipped: result.duplicatesSkipped,
      decisions_logged: createdDecisions.length,
    });
  });

  // 5. Run Full Pipeline Across Existing Sessions
  app.post('/api/pipeline/run', (req, res) => {
    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : undefined;
    const created = runPipelineForSessions(sessionId ? new Set([sessionId]) : undefined);
    res.json({
      decisions_logged: created.length,
      decisions: [...created].reverse(),
    });
  });

  // 6. Update Context Registry & Decoy Health
  app.put('/api/context', (req, res) => {
    const incoming = req.body as Partial<ContextSnapshot>;
    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: 'Invalid context payload' });
      return;
    }

    const next: ContextSnapshot = {
      ...labState.context,
      network_zone:
        incoming.network_zone === 'dmz' ||
        incoming.network_zone === 'internal' ||
        incoming.network_zone === 'research_lab'
          ? incoming.network_zone
          : labState.context.network_zone,
      asset_criticality:
        typeof incoming.asset_criticality === 'number'
          ? Math.max(0, Math.min(1, incoming.asset_criticality))
          : labState.context.asset_criticality,
      current_alert_severity:
        typeof incoming.current_alert_severity === 'number'
          ? Math.max(0, Math.min(1, incoming.current_alert_severity))
          : labState.context.current_alert_severity,
      host_cpu_utilization:
        typeof incoming.host_cpu_utilization === 'number'
          ? Math.max(0, Math.min(1, incoming.host_cpu_utilization))
          : labState.context.host_cpu_utilization,
      high_interaction_approved:
        typeof incoming.high_interaction_approved === 'boolean'
          ? incoming.high_interaction_approved
          : labState.context.high_interaction_approved,
      missing_context:
        typeof incoming.missing_context === 'boolean'
          ? incoming.missing_context
          : labState.context.missing_context,
      min_confidence_threshold:
        typeof incoming.min_confidence_threshold === 'number'
          ? Math.max(0.1, Math.min(0.95, incoming.min_confidence_threshold))
          : labState.context.min_confidence_threshold,
      decoys: Array.isArray(incoming.decoys) ? incoming.decoys : labState.context.decoys,
    };

    labState.context = next;
    saveStateToDisk(labState);
    res.json({ context: labState.context });
  });

  // 7. Run Decoy Health Probes
  app.post('/api/context/health-probe', (_req, res) => {
    const now = new Date().toISOString();
    labState.context = {
      ...labState.context,
      decoys: labState.context.decoys.map((d) => ({
        ...d,
        last_health_check: now,
      })),
    };
    saveStateToDisk(labState);
    res.json({ context: labState.context, checked_at: now });
  });

  // 8. Update Policy Weights & Modes
  app.put('/api/policy', (req, res) => {
    const incoming = req.body as Partial<PolicyConfig>;
    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: 'Invalid policy payload' });
      return;
    }

    const nextWeights = incoming.weights
      ? incoming.normalize_weights ?? labState.policyConfig.normalize_weights
        ? normalizeWeights(incoming.weights)
        : incoming.weights
      : labState.policyConfig.weights;

    labState.policyConfig = {
      ...labState.policyConfig,
      ...incoming,
      weights: nextWeights,
    };
    saveStateToDisk(labState);
    res.json({ policyConfig: labState.policyConfig });
  });

  // 9. Live Preview of S(h|b,c) without mutating audit log
  app.post('/api/policy/preview', (req, res) => {
    const sessionId = String(req.body?.session_id || '');
    const sessions = getSessions();
    const session = sessions.find((s) => s.session_id === sessionId) || sessions[0];
    if (!session) {
      res.status(404).json({ error: 'No session available for preview.' });
      return;
    }
    const profilerMode = req.body?.profiler_mode || labState.policyConfig.profiler_mode;
    const weights = req.body?.weights || labState.policyConfig.weights;
    const normalize = req.body?.normalize_weights ?? labState.policyConfig.normalize_weights;
    const context = req.body?.context || labState.context;

    const profile = profileBehaviour(session.features, profilerMode);
    const decision = selectHoneypot(profile, context, {
      weights,
      normalize,
      executionMode: labState.policyConfig.execution_mode,
    });

    res.json({
      session,
      profile,
      decision,
    });
  });

  // 10. Audit Log Chain Verification & Export
  app.get('/api/audit/verify', (_req, res) => {
    const verification = verifyAuditChain(labState.decisions);
    res.json(verification);
  });

  app.get('/api/audit/export', (_req, res) => {
    const jsonl = labState.decisions.map((d) => JSON.stringify(d)).join('\n');
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Content-Disposition', 'attachment; filename="audit_decisions.jsonl"');
    res.send(jsonl ? `${jsonl}\n` : '');
  });

  // 11. Run 5-Variant Evaluation & Ablation Suite
  app.post('/api/evaluation/run', (req, res) => {
    const split = req.body?.split === 'all' ? 'all' : 'held_out';
    const profilerMode =
      req.body?.profilerMode === 'statistical_scorer_v1'
        ? 'statistical_scorer_v1'
        : 'rule_engine_v1';
    const trials = Number(req.body?.trialsPerScenario || 5);
    const weights = req.body?.weights || labState.policyConfig.weights;

    const report = runEvaluationSuite({
      split,
      profilerMode,
      weights: labState.policyConfig.normalize_weights ? normalizeWeights(weights) : weights,
      trialsPerScenario: trials,
    });
    res.json(report);
  });

  app.get('/api/evaluation/csv', (req, res) => {
    const split = req.query.split === 'all' ? 'all' : 'held_out';
    const profilerMode =
      req.query.profilerMode === 'statistical_scorer_v1'
        ? 'statistical_scorer_v1'
        : 'rule_engine_v1';
    const report = runEvaluationSuite({
      split,
      profilerMode,
      weights: labState.policyConfig.weights,
      trialsPerScenario: 5,
    });
    const csv = evaluationToCsv(report);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="ablation_results.csv"');
    res.send(csv);
  });

  // 12. Improved Python & Docker Starter Artifacts
  app.get('/api/artifacts/python', (_req, res) => {
    res.json({ files: PYTHON_LAB_ARTIFACTS });
  });

  // 13. Reset or Clear Lab State
  app.post('/api/lab/reset', (req, res) => {
    const mode = req.body?.mode === 'empty' ? 'empty' : 'seed';
    if (mode === 'empty') {
      labState = {
        events: [],
        quarantined: [],
        duplicateCount: 0,
        context: createDefaultContext(),
        policyConfig: createInitialPolicyConfig(),
        decisions: [],
      };
    } else {
      labState = seedLabState();
    }
    saveStateToDisk(labState);
    res.json({ ok: true, summary: computeOverview() });
  });

  // Mount Vite dev middleware or static dist
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AegisDecept Lab server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
