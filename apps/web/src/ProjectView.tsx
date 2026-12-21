import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  aiStream,
  api,
  getToken,
  type Affect,
  type ArchitectureProposal,
  type Component,
  type Edge,
  type GeneratedStressor,
  type Metrics,
  type Residue,
  type ResidueProposal,
  type Stressor,
} from "./api";

type Tab = "matrix" | "graph" | "stressors" | "residues" | "risk" | "settings";

export function ProjectView({
  projectId,
  readOnly = false,
  onBack,
  onSignInPrompt,
}: {
  projectId: string;
  readOnly?: boolean;
  onBack: () => void;
  onSignInPrompt?: () => void;
}) {
  // Read-only (public / anonymous) views hit the unauthenticated /public/* routes.
  const base = readOnly ? `/public/projects/${projectId}` : `/projects/${projectId}`;
  const [tab, setTab] = useState<Tab>("matrix");
  const [components, setComponents] = useState<Component[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [stressors, setStressors] = useState<Stressor[]>([]);
  const [affects, setAffects] = useState<Affect[]>([]);
  const [residues, setResidues] = useState<Residue[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [enabled, setEnabled] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [stackFacts, setStackFacts] = useState<string[]>([]);
  const [stressorProposals, setStressorProposals] = useState<GeneratedStressor[] | null>(null);
  const [residueProposal, setResidueProposal] = useState<ResidueProposal | null>(null);
  const [architectureProposal, setArchitectureProposal] = useState<ArchitectureProposal | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const loadArchitecture = useCallback(async () => {
    const a = await api.get<{ components: Component[]; edges: Edge[] }>(`${base}/architecture`);
    setComponents(a.components);
    setEdges(a.edges);
  }, [base]);

  const loadStressors = useCallback(async () => {
    const s = await api.get<{ stressors: Stressor[]; affects: Affect[] }>(`${base}/stressors`);
    setStressors(s.stressors);
    setAffects(s.affects);
    setEnabled((prev) => {
      // Enable any newly-seen stressor by default.
      const next = new Set(prev);
      const known = new Set(prev);
      let changed = false;
      for (const st of s.stressors) if (!known.has(st.id)) {
        next.add(st.id);
        changed = true;
      }
      return changed || prev.size === 0 ? new Set(s.stressors.map((x) => x.id)) : prev;
    });
  }, [base]);

  const loadResidues = useCallback(async () => {
    const r = await api.get<{ residues: Residue[] }>(`${base}/residues`);
    setResidues(r.residues);
  }, [base]);

  const loadFacts = useCallback(async () => {
    if (readOnly) {
      setStackFacts([]);
      return;
    }
    try {
      const r = await api.get<{ facts: string[] }>(`/projects/${projectId}/stack-facts`);
      setStackFacts(r.facts);
    } catch {
      setStackFacts([]);
    }
  }, [projectId, readOnly]);

  const loadMetrics = useCallback(async () => {
    const en = [...enabledRef.current];
    // Always send the param (even empty) so "all stressors off" is an explicit
    // empty scenario, not mistaken for "no scenario → all on".
    const m = await api.get<{ metrics: Metrics }>(`${base}/metrics?enabled=${en.join(",")}`);
    setMetrics(m.metrics);
  }, [base]);

  const reloadAll = useCallback(async () => {
    await Promise.all([loadArchitecture(), loadStressors(), loadResidues(), loadFacts()]);
    await loadMetrics();
  }, [loadArchitecture, loadStressors, loadResidues, loadFacts, loadMetrics]);

  useEffect(() => {
    reloadAll();
  }, [reloadAll]);

  // Recompute metrics whenever the enabled scenario changes.
  useEffect(() => {
    if (stressors.length) loadMetrics();
  }, [enabled, stressors.length, loadMetrics]);

  // Live collaboration: refetch on broadcast. (Skipped in read-only/public view.)
  useEffect(() => {
    if (readOnly) return;
    const token = getToken();
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws?projectId=${projectId}&token=${token}`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "changed") {
          if (msg.resources.includes("architecture")) loadArchitecture();
          if (msg.resources.includes("stressors")) loadStressors();
          if (msg.resources.includes("residues") || msg.resources.includes("attractors")) loadResidues();
          if (msg.resources.includes("metrics")) loadMetrics();
        }
      } catch {
        /* ignore */
      }
    };
    return () => ws.close();
  }, [projectId, readOnly, loadArchitecture, loadStressors, loadResidues, loadMetrics]);

  function toggleStressorEnabled(id: string) {
    setEnabled((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function toggleAffect(stressorId: string, componentId: string, on: boolean) {
    if (readOnly) return;
    await api.put(`/projects/${projectId}/affects`, { stressorId, componentId, on });
    await loadStressors();
    await loadMetrics();
  }

  async function seed() {
    setBusy("Seeding EV-charging demo…");
    try {
      await api.post(`/projects/${projectId}/seed`);
      await reloadAll();
    } finally {
      setBusy(null);
    }
  }

  async function generateStressors(count: number, label: string) {
    setBusy(label);
    try {
      await aiStream(`/projects/${projectId}/ai/generate-stressors`, { count, focus: [] }, (event, data) => {
        if (event === "error") throw new Error(data.message);
        if (event === "result") setStressorProposals(data.proposals ?? []);
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function acceptStressorProposals() {
    if (!stressorProposals?.length) return;
    setBusy("Accepting reviewed stressors…");
    try {
      await api.post(`/projects/${projectId}/ai/accept-stressors`, { stressors: stressorProposals });
      setStressorProposals(null);
      await loadStressors();
      await loadMetrics();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function deriveResidue(stressorId: string) {
    setBusy("Proposing attractor + residue for review…");
    try {
      await aiStream(`/projects/${projectId}/ai/derive-residue`, { stressorId }, (event, data) => {
        if (event === "error") throw new Error(data.message);
        if (event === "result") setResidueProposal(data as ResidueProposal);
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function acceptResidueProposal() {
    if (!residueProposal) return;
    setBusy("Accepting reviewed residue…");
    try {
      await api.post(`/projects/${projectId}/ai/accept-residue`, residueProposal);
      setResidueProposal(null);
      await loadResidues();
      await loadMetrics();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function proposeArchitecture(instruction: string) {
    setBusy("Proposing architecture edits for review…");
    try {
      await aiStream(`/projects/${projectId}/ai/modify-architecture`, { instruction }, (event, data) => {
        if (event === "error") throw new Error(data.message);
        if (event === "result") setArchitectureProposal(data as ArchitectureProposal);
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function acceptArchitectureProposal() {
    if (!architectureProposal) return;
    setBusy("Accepting reviewed architecture edits…");
    try {
      await api.post(`/projects/${projectId}/ai/accept-architecture`, architectureProposal);
      setArchitectureProposal(null);
      await loadArchitecture();
      await loadMetrics();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function setStressorSplit(id: string, split: "train" | "holdout") {
    await api.patch(`/projects/${projectId}/stressors/${id}`, { split });
    await loadStressors();
    await loadMetrics();
  }

  const tabs: Tab[] = readOnly
    ? ["matrix", "graph", "stressors", "residues", "risk"]
    : ["matrix", "graph", "stressors", "residues", "risk", "settings"];

  return (
    <div className="container">
      <div className="row" style={{ marginBottom: 12 }}>
        <button onClick={onBack}>← Gallery</button>
        <div className="spacer" />
        {readOnly ? (
          <>
            <span className="badge">👁 public read-only</span>
            {onSignInPrompt && (
              <button className="primary" onClick={onSignInPrompt} title="Sign in to create and edit your own analyses">
                Sign in to edit
              </button>
            )}
            <a href={`/api${base}/export`} onClick={(e) => downloadExport(e, base)}>
              <button>Export JSON</button>
            </a>
          </>
        ) : (
          <>
            <button onClick={seed} disabled={!!busy}>
              Seed EV demo
            </button>
            <button
              onClick={() => generateStressors(30, "Generating a diverse stressor set with your key…")}
              disabled={!!busy}
              title="AI-generate ~30 stressors spanning all categories, from your BYOK key"
            >
              ✨ Generate stressors (AI)
            </button>
            <button
              onClick={() => generateStressors(10, "Simulating 10 wild, high-novelty stressors…")}
              disabled={!!busy}
              title="AI-generate 10 deliberately extreme 'black swan' stressors to probe the unexpected"
            >
              🎲 Suggest 10 wild stressors
            </button>
            <a href={`/api/projects/${projectId}/export`} onClick={(e) => downloadExport(e, `/projects/${projectId}`)}>
              <button>Export state.json</button>
            </a>
          </>
        )}
      </div>
      {busy && <div className="panel muted">{busy}</div>}

      {metrics && <MetricsBar metrics={metrics} stressorCount={stressors.length} />}

      {stressorProposals && (
        <ProposalPanel
          title="Review generated stressors"
          note="These drafts are not on the graph yet. Accept them only after you have read and challenged the list."
          onAccept={acceptStressorProposals}
          onDiscard={() => setStressorProposals(null)}
          busy={!!busy}
        >
          {stressorProposals.map((s, i) => (
            <div className="item" key={i}>
              <b>{s.name}</b> <span className="badge">{s.category}</span>{" "}
              <span className="badge">novelty {s.novelty}</span>
              <div className="muted">{s.description}</div>
            </div>
          ))}
        </ProposalPanel>
      )}

      {residueProposal && (
        <ProposalPanel
          title="Review residue proposal"
          note={
            residueProposal.grounded
              ? "Citations match confirmed stack facts. Accept only if the residue is minimal and you can defend it."
              : "This proposal is ungrounded. Fix citations against real stack facts before accepting."
          }
          onAccept={residueProposal.grounded ? acceptResidueProposal : undefined}
          onDiscard={() => setResidueProposal(null)}
          busy={!!busy}
        >
          <div className="item">
            <b>Attractor:</b> {residueProposal.attractor.name}
            <div className="muted">{residueProposal.attractor.description}</div>
          </div>
          <div className="item">
            <b>{residueProposal.residue.name}</b>
            <div>{residueProposal.residue.minimalChangeDescription}</div>
            <div className="muted">citations: {residueProposal.residue.stackFitCitations.join("; ") || "(none)"}</div>
            {!residueProposal.grounded && (
              <div className="err">
                {residueProposal.missingCitations
                  ? "No citations returned."
                  : `Ungrounded: ${residueProposal.ungroundedCitations.join("; ")}`}
              </div>
            )}
          </div>
        </ProposalPanel>
      )}

      {architectureProposal && (
        <ProposalPanel
          title="Review architecture proposal"
          note="The graph is unchanged until you accept. Rejected edges had unknown endpoints."
          onAccept={acceptArchitectureProposal}
          onDiscard={() => setArchitectureProposal(null)}
          busy={!!busy}
        >
          <div className="muted">{architectureProposal.notes}</div>
          {architectureProposal.addComponents.map((c) => (
            <div className="item" key={c.name}>+ {c.name} [{c.kind}]</div>
          ))}
          {architectureProposal.addEdges.map((e, i) => (
            <div className="item" key={i}>{e.from} → {e.to} ({e.kind})</div>
          ))}
          {architectureProposal.rejectedEdges.map((e, i) => (
            <div className="item err" key={`r${i}`}>{e.from} → {e.to}: {e.reason}</div>
          ))}
        </ProposalPanel>
      )}

      <div className="tabs">
        {tabs.map((t) => (
          <div key={t} className={`tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </div>
        ))}
      </div>

      {tab === "matrix" && (
        <MatrixGrid
          components={components}
          stressors={stressors}
          affects={affects}
          enabled={enabled}
          metrics={metrics}
          readOnly={readOnly}
          onToggleStressor={toggleStressorEnabled}
          onToggleAffect={toggleAffect}
        />
      )}
      {tab === "graph" && (
        <ArchitectureGraph
          components={components}
          edges={edges}
          metrics={metrics}
          readOnly={readOnly}
          onPropose={proposeArchitecture}
          busy={!!busy}
        />
      )}
      {tab === "stressors" && (
        <StressorBoard
          projectId={projectId}
          stressors={stressors}
          residues={residues}
          onDerive={deriveResidue}
          onReload={async () => {
            await loadStressors();
            await loadMetrics();
          }}
          onSplit={setStressorSplit}
          busy={!!busy}
          readOnly={readOnly}
        />
      )}
      {tab === "residues" && (
        <ResidueList
          projectId={projectId}
          residues={residues}
          stressors={stressors}
          stackFacts={stackFacts}
          readOnly={readOnly}
          onReload={async () => {
            await loadResidues();
            await loadMetrics();
          }}
        />
      )}
      {tab === "risk" && (
        <RiskDashboard metrics={metrics} components={components} stressors={stressors} residues={residues} />
      )}
      {tab === "settings" && !readOnly && <Settings projectId={projectId} />}
    </div>
  );
}

function downloadExport(e: React.MouseEvent, base: string) {
  e.preventDefault();
  const token = getToken();
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  fetch(`/api${base}/export`, { headers })
    .then((r) => r.blob())
    .then((b) => {
      const url = URL.createObjectURL(b);
      const a = document.createElement("a");
      a.href = url;
      a.download = "state.json";
      a.click();
      URL.revokeObjectURL(url);
    });
}

function ProposalPanel({
  title,
  note,
  children,
  onAccept,
  onDiscard,
  busy,
}: {
  title: string;
  note: string;
  children: ReactNode;
  onAccept?: () => void;
  onDiscard: () => void;
  busy: boolean;
}) {
  return (
    <div className="panel">
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      <div className="muted" style={{ marginBottom: 8 }}>{note}</div>
      <div className="list">{children}</div>
      <div className="row" style={{ marginTop: 12 }}>
        {onAccept && (
          <button className="primary" onClick={onAccept} disabled={busy}>
            Accept after review
          </button>
        )}
        <button onClick={onDiscard} disabled={busy}>Discard</button>
      </div>
    </div>
  );
}

function MetricsBar({ metrics, stressorCount }: { metrics: Metrics; stressorCount: number }) {
  return (
    <div className="panel row" style={{ justifyContent: "space-around" }}>
      <div className="metric">
        <div className="val">{metrics.N}</div>
        <div className="lbl">Components (N)</div>
      </div>
      <div className="metric" title="Average coupling per component: shared-stressor pairs plus architecture edges">
        <div className="val">{metrics.K.toFixed(2)}</div>
        <div className="lbl">Coupling (K)</div>
      </div>
      <div className="metric">
        <div className="val">
          {metrics.enabledStressorCount}/{stressorCount}
        </div>
        <div className="lbl">Stressors on</div>
      </div>
      <div className="metric">
        <div className="val">{metrics.uncoveredStressors.length}</div>
        <div className="lbl">Uncovered</div>
      </div>
      <div className="metric">
        <div className="val">{metrics.ungroundedResidues.length}</div>
        <div className="lbl">Ungrounded</div>
      </div>
      <div className="metric" title="Hold-out stressors covered by the frozen residue stack">
        <div className="val">
          {metrics.holdout.holdoutStressorIds.length === 0
            ? "—"
            : `${metrics.holdout.holdoutCovered.length}/${metrics.holdout.holdoutStressorIds.length}`}
        </div>
        <div className="lbl">Hold-out covered</div>
      </div>
    </div>
  );
}

function critColor(crit: number, max: number): string {
  if (crit <= 0 || max <= 0) return "transparent";
  const t = crit / max;
  const r = Math.round(74 + t * (255 - 74));
  const g = Math.round(158 - t * 100);
  const b = Math.round(255 - t * 200);
  return `rgba(${r},${g},${b},${0.25 + t * 0.45})`;
}

/** Compact C0x → name key, shared by the Matrix and Graph tabs so the ids are legible. */
function ComponentLegend({ components, hot }: { components: Component[]; hot?: Set<string> }) {
  if (components.length === 0) return null;
  return (
    <div className="row" style={{ gap: 6, marginBottom: 10, alignItems: "flex-start" }}>
      <span className="cat" style={{ alignSelf: "center" }}>components:</span>
      {components.map((c) => (
        <span
          key={c.id}
          className="badge"
          title={`${c.kind}${c.responsibilities?.length ? ` — ${c.responsibilities.join("; ")}` : ""}`}
        >
          <b style={{ color: "var(--accent)" }}>{c.id}</b> {c.name}
          {hot?.has(c.id) && <span title="hotspot"> 🔴</span>}
        </span>
      ))}
    </div>
  );
}

function MatrixGrid({
  components,
  stressors,
  affects,
  enabled,
  metrics,
  readOnly,
  onToggleStressor,
  onToggleAffect,
}: {
  components: Component[];
  stressors: Stressor[];
  affects: Affect[];
  enabled: Set<string>;
  metrics: Metrics | null;
  readOnly?: boolean;
  onToggleStressor: (id: string) => void;
  onToggleAffect: (s: string, c: string, on: boolean) => void;
}) {
  const affectSet = useMemo(() => new Set(affects.map((a) => `${a.stressorId}|${a.componentId}`)), [affects]);
  const crit = metrics?.componentCriticality ?? {};
  const maxCrit = Math.max(1, ...Object.values(crit));
  const hot = new Set(metrics?.hotComponents ?? []);

  if (components.length === 0 || stressors.length === 0) {
    return (
      <div className="panel muted">
        Add components and stressors (or “Seed EV demo”) to build the incidence matrix. Rows are stressors, columns are
        components. Toggle a stressor row on/off to see risk recompute live.
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="muted" style={{ marginBottom: 8 }}>
        Rows = stressors, columns = components.{" "}
        {readOnly ? "" : "Click a cell to set which components a stressor hits. "}
        Toggle the ● to enable/disable a stressor in the current scenario — metrics above recompute live.
      </div>
      <ComponentLegend components={components} hot={hot} />
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th className="rowhdr">stressor \ component</th>
              {components.map((c) => (
                <th key={c.id} title={`${c.id} = ${c.name} (${c.kind})`} style={{ background: hot.has(c.id) ? "var(--hot)" : undefined }}>
                  {c.id}
                </th>
              ))}
            </tr>
            <tr>
              <th className="rowhdr muted">criticality →</th>
              {components.map((c) => (
                <th key={c.id} className="crit-cell" style={{ background: critColor(crit[c.id] ?? 0, maxCrit) }}>
                  {crit[c.id] ?? 0}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stressors.map((s) => {
              const on = enabled.has(s.id);
              return (
                <tr key={s.id} style={{ opacity: on ? 1 : 0.45 }}>
                  <th className="rowhdr" title={s.description}>
                    <span className="toggle" onClick={() => onToggleStressor(s.id)}>
                      {on ? "🔵" : "⚪"}
                    </span>{" "}
                    <span className="cat">{s.category}</span> {s.name.slice(0, 34)}
                  </th>
                  {components.map((c) => {
                    const cellOn = affectSet.has(`${s.id}|${c.id}`);
                    return (
                      <td
                        key={c.id}
                        className={cellOn ? "cell-on" : "cell-off"}
                        onClick={() => onToggleAffect(s.id, c.id, !cellOn)}
                      >
                        {cellOn ? "●" : "·"}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ArchitectureGraph({
  components,
  edges,
  metrics,
  readOnly,
  onPropose,
  busy,
}: {
  components: Component[];
  edges: Edge[];
  metrics: Metrics | null;
  readOnly?: boolean;
  onPropose?: (instruction: string) => void;
  busy?: boolean;
}) {
  const [instruction, setInstruction] = useState("");
  const W = 900;
  const H = 420;
  const cx = W / 2;
  const cy = H / 2;
  const rad = Math.min(W, H) / 2 - 60;
  const crit = metrics?.componentCriticality ?? {};
  const maxCrit = Math.max(1, ...Object.values(crit));
  const hot = new Set(metrics?.hotComponents ?? []);
  const pos = new Map<string, { x: number; y: number }>();
  components.forEach((c, i) => {
    const ang = (2 * Math.PI * i) / Math.max(1, components.length) - Math.PI / 2;
    pos.set(c.id, { x: cx + rad * Math.cos(ang), y: cy + rad * Math.sin(ang) });
  });

  if (components.length === 0) {
    return (
      <div className="panel">
        <div className="muted">No components yet.</div>
        {!readOnly && onPropose && (
          <div className="row" style={{ marginTop: 12 }}>
            <input
              placeholder="Propose an architecture edit for review…"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
            <button
              disabled={busy || !instruction.trim()}
              onClick={() => {
                onPropose(instruction.trim());
                setInstruction("");
              }}
            >
              Propose edit
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="panel">
      <ComponentLegend components={components} hot={hot} />
      <svg className="svg-graph" viewBox={`0 0 ${W} ${H}`}>
        {edges.map((e, i) => {
          const a = pos.get(e.from);
          const b = pos.get(e.to);
          if (!a || !b) return null;
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#3a4757" strokeWidth={1.5} />;
        })}
        {components.map((c) => {
          const p = pos.get(c.id)!;
          const cv = crit[c.id] ?? 0;
          const r = 16 + (cv / maxCrit) * 18;
          const fill = hot.has(c.id) ? "#ff5252" : critColor(cv, maxCrit) || "#2a3441";
          return (
            <g key={c.id}>
              <circle cx={p.x} cy={p.y} r={r} fill={fill} stroke="#4a9eff" strokeWidth={1.5} />
              <text x={p.x} y={p.y - r - 6} textAnchor="middle" fill="#dbe3ec" fontSize={11}>
                <tspan fill="#4a9eff" fontWeight={700}>{c.id}</tspan> {c.name.slice(0, 18)}
              </text>
              <text x={p.x} y={p.y + 4} textAnchor="middle" fill="#04121f" fontSize={11} fontWeight={700}>
                {cv}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="muted" style={{ marginTop: 8 }}>
        Node size &amp; colour = live criticality (how many enabled stressors hit it). Red = hotspot.
      </div>
      {!readOnly && onPropose && (
        <div className="row" style={{ marginTop: 12 }}>
          <input
            placeholder="Propose an architecture edit for review…"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
          <button
            disabled={busy || !instruction.trim()}
            onClick={() => {
              onPropose(instruction.trim());
              setInstruction("");
            }}
          >
            Propose edit
          </button>
        </div>
      )}
    </div>
  );
}

function StressorBoard({
  projectId,
  stressors,
  residues,
  onDerive,
  onReload,
  onSplit,
  busy,
  readOnly,
}: {
  projectId: string;
  stressors: Stressor[];
  residues: Residue[];
  onDerive: (id: string) => void;
  onReload: () => void;
  onSplit: (id: string, split: "train" | "holdout") => void;
  busy: boolean;
  readOnly?: boolean;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("tech");
  const [description, setDescription] = useState("");
  const [novelty, setNovelty] = useState(3);
  const coveredStressors = useMemo(() => {
    const s = new Set<string>();
    for (const r of residues) if (r.integrated) for (const sid of r.appliesToStressors) s.add(sid);
    return s;
  }, [residues]);
  const byCat = useMemo(() => {
    const m = new Map<string, Stressor[]>();
    for (const s of stressors) {
      const l = m.get(s.category) ?? [];
      l.push(s);
      m.set(s.category, l);
    }
    return [...m.entries()].sort();
  }, [stressors]);

  async function del(id: string) {
    await api.del(`/projects/${projectId}/stressors/${id}`);
    onReload();
  }

  async function addHuman() {
    if (!name.trim()) return;
    await api.post(`/projects/${projectId}/stressors`, {
      name: name.trim(),
      category,
      novelty,
      description,
      split: "train",
    });
    setName("");
    setDescription("");
    onReload();
  }

  return (
    <div>
      {!readOnly && (
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Add a stressor yourself</h3>
          <div className="muted" style={{ marginBottom: 8 }}>
            Human-authored stressors are first-class. Mark wild or unseen ones as hold-out so they stay out of residue authoring.
          </div>
          <div className="row">
            <input placeholder="Stressor name" value={name} onChange={(e) => setName(e.target.value)} />
            <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ maxWidth: 180 }}>
              {["regulatory", "market", "tech", "human", "adversarial", "environmental", "supply-chain", "scale", "time"].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input type="number" min={1} max={5} value={novelty} onChange={(e) => setNovelty(Number(e.target.value))} style={{ maxWidth: 80 }} />
            <button className="primary" onClick={addHuman}>Add stressor</button>
          </div>
          <textarea placeholder="Business consequence" value={description} onChange={(e) => setDescription(e.target.value)} style={{ marginTop: 8 }} />
        </div>
      )}
      {byCat.map(([cat, list]) => (
        <div className="panel" key={cat}>
          <div className="cat" style={{ marginBottom: 8 }}>
            {cat} ({list.length})
          </div>
          <div className="list">
            {list.map((s) => (
              <div className="item" key={s.id}>
                <div className="row">
                  <b>{s.name}</b>
                  <span className="badge">novelty {s.novelty}</span>
                  <span className="badge">{s.horizon}</span>
                  <span className="badge">{s.split === "holdout" ? "hold-out" : "train"}</span>
                  {s.source && <span className="badge">{s.source}</span>}
                  {coveredStressors.has(s.id) && <span className="badge ok">has residue</span>}
                  <div className="spacer" />
                  {!readOnly && (
                    <>
                      <button
                        onClick={() => onSplit(s.id, s.split === "holdout" ? "train" : "holdout")}
                        disabled={busy}
                      >
                        {s.split === "holdout" ? "Move to train" : "Hold out"}
                      </button>
                      {s.split !== "holdout" && (
                        <button onClick={() => onDerive(s.id)} disabled={busy}>
                          Propose residue
                        </button>
                      )}
                      <button onClick={() => del(s.id)}>✕</button>
                    </>
                  )}
                </div>
                <div className="muted" style={{ marginTop: 4 }}>
                  {s.description}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {stressors.length === 0 && <div className="panel muted">No stressors yet. Seed the demo or generate with AI.</div>}
    </div>
  );
}

function ResidueList({
  projectId,
  residues,
  stressors,
  stackFacts,
  readOnly,
  onReload,
}: {
  projectId: string;
  residues: Residue[];
  stressors: Stressor[];
  stackFacts: string[];
  readOnly?: boolean;
  onReload: () => void;
}) {
  const names = new Map(stressors.map((s) => [s.id, s.name]));
  const trainStressors = stressors.filter((s) => s.split !== "holdout");
  const [name, setName] = useState("");
  const [intent, setIntent] = useState("");
  const [change, setChange] = useState("");
  const [stressorId, setStressorId] = useState(trainStressors[0]?.id ?? "");
  const [citation, setCitation] = useState(stackFacts[0] ?? "");

  async function addHuman() {
    if (!name.trim() || !stressorId || !citation) return;
    await api.post(`/projects/${projectId}/residues`, {
      name: name.trim(),
      intent: intent.trim() || name.trim(),
      minimalChangeDescription: change.trim(),
      appliesToStressors: [stressorId],
      stackFitCitations: [citation],
    });
    setName("");
    setIntent("");
    setChange("");
    onReload();
  }

  return (
    <div className="panel">
      <div className="muted" style={{ marginBottom: 8 }}>
        The residue stack — the minimal changes that let the business survive each stressor. Write them yourself, or
        review an AI proposal before it is saved. Hold-out stressors stay off this authoring list.
      </div>
      {!readOnly && (
        <div className="panel" style={{ background: "var(--panel2)" }}>
          <h3 style={{ marginTop: 0 }}>Add a residue yourself</h3>
          {stackFacts.length === 0 ? (
            <div className="muted">Add confirmed stack facts in the project before citing them.</div>
          ) : (
            <>
              <div className="row">
                <input placeholder="Residue name" value={name} onChange={(e) => setName(e.target.value)} />
                <select value={stressorId} onChange={(e) => setStressorId(e.target.value)} style={{ maxWidth: 240 }}>
                  {trainStressors.map((s) => (
                    <option key={s.id} value={s.id}>{s.id} {s.name}</option>
                  ))}
                </select>
                <select value={citation} onChange={(e) => setCitation(e.target.value)} style={{ maxWidth: 280 }}>
                  {stackFacts.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
                <button className="primary" onClick={addHuman}>Add residue</button>
              </div>
              <input placeholder="Intent" value={intent} onChange={(e) => setIntent(e.target.value)} style={{ marginTop: 8 }} />
              <textarea placeholder="Minimal change" value={change} onChange={(e) => setChange(e.target.value)} style={{ marginTop: 8 }} />
            </>
          )}
        </div>
      )}
      <div className="list">
        {residues.map((r) => (
          <div className="item" key={r.id}>
            <div className="row">
              <b>{r.name}</b>
              {r.estimatedCost && <span className="badge">cost: {r.estimatedCost}</span>}
              <span className="badge">{r.appliesToStressors.length} stressor(s)</span>
            </div>
            <div style={{ marginTop: 4 }}>{r.minimalChangeDescription}</div>
            <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>
              covers: {r.appliesToStressors.map((s) => names.get(s) ?? s).join(", ")}
              {r.stackFitCitations?.length ? ` · cites: ${r.stackFitCitations.join("; ")}` : " · ungrounded"}
              {r.source ? ` · ${r.source}` : ""}
            </div>
          </div>
        ))}
        {residues.length === 0 && <div className="muted">No residues yet. Derive them from stressors on the Stressors tab.</div>}
      </div>
    </div>
  );
}

function RiskDashboard({
  metrics,
  components,
  stressors,
  residues,
}: {
  metrics: Metrics | null;
  components: Component[];
  stressors: Stressor[];
  residues: Residue[];
}) {
  const compName = useMemo(() => new Map(components.map((c) => [c.id, c.name])), [components]);
  const covered = useMemo(() => {
    const s = new Set<string>();
    for (const r of residues) if (r.integrated) for (const sid of r.appliesToStressors) s.add(sid);
    return s;
  }, [residues]);
  const uncoveredIds = new Set(metrics?.uncoveredStressors ?? []);

  if (!metrics || components.length === 0 || stressors.length === 0) {
    return (
      <div className="panel muted">
        No diagnostics yet. Add components and stressors — or “Seed demo” — then this page lists uncovered stressors,
        ungrounded residues, coupling, and the hold-out split.
      </div>
    );
  }

  const crit = metrics.componentCriticality;
  const maxCrit = Math.max(1, ...Object.values(crit));
  const hot = new Set(metrics.hotComponents);
  const topComponents = [...components]
    .map((c) => ({ c, v: crit[c.id] ?? 0 }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 8);

  const topStressors = [...stressors]
    .map((s) => ({ s, v: metrics.stressorBlastRadius[s.id] ?? 0 }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 8);

  const gaps = stressors
    .filter((s) => uncoveredIds.has(s.id) || !covered.has(s.id))
    .sort((a, b) => b.novelty - a.novelty);

  const pairs = [...metrics.coupledPairs].sort((a, b) => b.sharedStressors - a.sharedStressors).slice(0, 8);
  const residueName = new Map(residues.map((r) => [r.id, r.name]));

  return (
    <div>
      <div className="panel">
        <div className="row" style={{ alignItems: "center", gap: 20 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>Diagnostics, not a grade</div>
            <div className="muted">
              These numbers describe the current graph. They do not certify the architecture. Hold-out stressors stay
              unseen while residues are authored, then test the frozen stack.
            </div>
          </div>
          <button onClick={() => window.print()} title="Open the browser print dialog to save a PDF">
            🖨 Print diagnostics
          </button>
        </div>
      </div>

      <div className="panel row" style={{ justifyContent: "space-around" }}>
        <div className="metric"><div className="val">{metrics.N}</div><div className="lbl">Components</div></div>
        <div className="metric"><div className="val">{metrics.K.toFixed(2)}</div><div className="lbl">Coupling (K)</div></div>
        <div className="metric"><div className="val">{metrics.uncoveredStressors.length}</div><div className="lbl">Uncovered</div></div>
        <div className="metric"><div className="val">{metrics.ungroundedResidues.length}</div><div className="lbl">Ungrounded</div></div>
        <div className="metric"><div className="val">{metrics.holdout.holdoutUncovered.length}</div><div className="lbl">Hold-out gaps</div></div>
        <div className="metric"><div className="val">{metrics.openAssumptions.length}</div><div className="lbl">Open assumptions</div></div>
      </div>

      <div className="grid-cards">
        {/* 3. Top critical components */}
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Most exposed components</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Where enabled stressors converge. Higher = more ways to fail.</div>
          <div className="list">
            {topComponents.map(({ c, v }) => (
              <div className="item row" key={c.id} style={{ background: critColor(v, maxCrit) }}>
                <b>{c.name}</b>
                <span className="cat">{c.kind}</span>
                {hot.has(c.id) && <span className="badge err">hotspot</span>}
                <div className="spacer" />
                <span className="badge">{v} stressor(s)</span>
              </div>
            ))}
            {topComponents.length === 0 && <div className="muted">No stressor hits mapped yet.</div>}
          </div>
        </div>

        {/* 4. Highest blast-radius stressors */}
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Highest blast-radius stressors</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>One event, many components — systemic risk.</div>
          <div className="list">
            {topStressors.map(({ s, v }) => (
              <div className="item row" key={s.id}>
                <span className="cat">{s.category}</span>
                <b>{s.name}</b>
                {!covered.has(s.id) && <span className="badge err">no mitigation</span>}
                <div className="spacer" />
                <span className="badge">hits {v}</span>
              </div>
            ))}
            {topStressors.length === 0 && <div className="muted">No stressor hits mapped yet.</div>}
          </div>
        </div>

        {/* 5. Coverage gaps */}
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Uncovered stressors</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Enabled stressors with no integrated residue. Gap residues do not count as coverage.</div>
          <div className="list">
            {gaps.map((s) => (
              <div className="item row" key={s.id}>
                <span className="cat">{s.category}</span>
                <b>{s.name}</b>
                <div className="spacer" />
                <span className="badge">novelty {s.novelty}</span>
              </div>
            ))}
            {gaps.length === 0 && <div className="muted">Every listed stressor currently has a residue. That is in-sample coverage, not a hold-out result.</div>}
          </div>
        </div>

        {/* 6. Hidden coupling */}
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Hidden coupling</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Component pairs that fail together through a shared stressor.</div>
          <div className="list">
            {pairs.map((p, i) => (
              <div className="item row" key={i}>
                <b>{compName.get(p.a) ?? p.a}</b>
                <span className="muted">↔</span>
                <b>{compName.get(p.b) ?? p.b}</b>
                <div className="spacer" />
                <span className="badge">{p.sharedStressors} shared</span>
              </div>
            ))}
            {pairs.length === 0 && <div className="ok">No shared-stressor coupling detected. ✓</div>}
          </div>
        </div>
      </div>

      <div className="grid-cards">
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Ungrounded residues</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Citations that do not match confirmed stack facts.</div>
          <div className="list">
            {metrics.ungroundedResidues.map((id) => (
              <div className="item" key={id}><b>{id}</b> {residueName.get(id) ?? ""}</div>
            ))}
            {metrics.ungroundedResidues.length === 0 && <div className="muted">No ungrounded residues flagged.</div>}
          </div>
        </div>
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Top-coupled residues</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Residues with the most recorded couplings.</div>
          <div className="list">
            {metrics.topCoupledResidues.filter((r) => r.degree > 0).map((r) => (
              <div className="item row" key={r.id}>
                <b>{r.id}</b> {residueName.get(r.id) ?? ""}
                <div className="spacer" />
                <span className="badge">{r.degree} coupling(s)</span>
              </div>
            ))}
            {metrics.topCoupledResidues.every((r) => r.degree === 0) && <div className="muted">No residue couplings recorded.</div>}
          </div>
        </div>
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Hold-out split</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
            Train coverage {Math.round(metrics.holdout.trainCoverage * 100)}% · hold-out coverage {Math.round(metrics.holdout.holdoutCoverage * 100)}%.
            Leakage means a residue already names a hold-out stressor.
          </div>
          <div className="list">
            {metrics.holdout.holdoutUncovered.map((id) => {
              const s = stressors.find((x) => x.id === id);
              return (
                <div className="item row" key={id}>
                  <b>{s?.name ?? id}</b>
                  <span className="badge err">unseen / uncovered</span>
                </div>
              );
            })}
            {metrics.holdout.leakageResidueIds.map((id) => (
              <div className="item row" key={`leak-${id}`}>
                <b>{id}</b>
                <span className="badge">hold-out leakage</span>
              </div>
            ))}
            {metrics.holdout.holdoutStressorIds.length === 0 && (
              <div className="muted">No hold-out stressors yet. Mark some stressors as hold-out before freezing the residue stack.</div>
            )}
          </div>
        </div>
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Open assumptions</h3>
          <div className="list">
            {metrics.openAssumptions.map((a, i) => (
              <div className="item" key={i}>{a}</div>
            ))}
            {metrics.openAssumptions.length === 0 && <div className="muted">No open assumptions recorded on the architecture.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Settings({ projectId }: { projectId: string }) {
  const [keys, setKeys] = useState<{ provider: string; updatedAt: string }[]>([]);
  const [apiKey, setApiKey] = useState("");
  const [tokens, setTokens] = useState<{ label: string; createdAt: string }[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenLabel, setTokenLabel] = useState("claude-code");
  const [factsText, setFactsText] = useState("");

  const load = () => {
    api.get<{ keys: typeof keys }>("/keys").then((r) => setKeys(r.keys));
    api.get<{ tokens: typeof tokens }>(`/projects/${projectId}/tokens`).then((r) => setTokens(r.tokens)).catch(() => {});
    api.get<{ facts: string[] }>(`/projects/${projectId}/stack-facts`).then((r) => setFactsText(r.facts.join("\n"))).catch(() => {});
  };
  useEffect(() => {
    load();
  }, [projectId]);

  async function saveKey() {
    await api.put("/keys/anthropic", { apiKey });
    setApiKey("");
    load();
  }
  async function makeToken() {
    const r = await api.post<{ token: string }>(`/projects/${projectId}/tokens`, { label: tokenLabel });
    setNewToken(r.token);
    load();
  }
  async function saveFacts() {
    const facts = factsText.split("\n").map((s) => s.trim()).filter(Boolean);
    await api.put(`/projects/${projectId}/stack-facts`, { facts });
    load();
  }

  return (
    <div>
      <div className="panel">
        <h3>Confirmed stack facts</h3>
        <p className="muted">
          One fact per line. Residues must cite these strings. AI proposals that invent citations are flagged and cannot be accepted.
        </p>
        <textarea value={factsText} onChange={(e) => setFactsText(e.target.value)} rows={6} />
        <div className="row" style={{ marginTop: 8 }}>
          <button className="primary" onClick={saveFacts}>Save stack facts</button>
        </div>
      </div>

      <div className="panel">
        <h3>BYOK — your Anthropic API key</h3>
        <p className="muted">
          Stored encrypted at rest (AES-256-GCM). Used for “Generate stressors” and “Derive residue”. Never returned to
          the browser.
        </p>
        <div className="row">
          <input placeholder="sk-ant-…" value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" style={{ maxWidth: 360 }} />
          <button className="primary" onClick={saveKey} disabled={!apiKey}>
            Save key
          </button>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {keys.length ? `Saved: ${keys.map((k) => k.provider).join(", ")}` : "No key saved yet."}
        </div>
      </div>

      <div className="panel">
        <h3>MCP server access</h3>
        <p className="muted">
          Drive this project from Claude Code / Claude Desktop. Create a token, then add the server:
        </p>
        <pre style={{ background: "var(--panel2)", padding: 10, borderRadius: 6, overflow: "auto" }}>
{`claude mcp add stressforge --transport http \\
  ${location.origin}/mcp \\
  --header "Authorization: Bearer <token>"`}
        </pre>
        <div className="row">
          <input value={tokenLabel} onChange={(e) => setTokenLabel(e.target.value)} style={{ maxWidth: 220 }} />
          <button onClick={makeToken}>Create token</button>
        </div>
        {newToken && (
          <div className="panel" style={{ marginTop: 10 }}>
            <div className="ok">Copy now — shown only once:</div>
            <code>{newToken}</code>
          </div>
        )}
        <div className="muted" style={{ marginTop: 8 }}>
          {tokens.length ? `Active tokens: ${tokens.map((t) => t.label).join(", ")}` : "No tokens yet."}
        </div>
      </div>
    </div>
  );
}
