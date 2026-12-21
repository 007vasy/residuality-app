/**
 * The operations an MCP client can drive. The API layer implements this per
 * project (resolved from the MCP bearer token), wiring Neo4j + the project
 * owner's BYOK key + WebSocket broadcast so external-agent changes show up live
 * in the web UI.
 */
import type {
  AnalysisState,
  ArchitectureProposal,
  AttractorNode,
  ComponentEdge,
  ComponentNode,
  CoupledResidue,
  HoldoutReport,
  ResidueNode,
  ResidueProposal,
  StressorNode,
} from "@stressforge/core";

export interface ArchitectureView {
  architectureId: string | null;
  summary: string;
  businessContext?: string;
  components: ComponentNode[];
  edges: ComponentEdge[];
}

export interface MetricsView {
  N: number;
  K: number;
  enabledStressorCount: number;
  componentCriticality: Record<string, number>;
  stressorBlastRadius: Record<string, number>;
  coupledPairs: { a: string; b: string; sharedStressors: number }[];
  hotComponents: string[];
  coverage: number;
  uncoveredStressors: string[];
  ungroundedResidues: string[];
  topCoupledResidues: CoupledResidue[];
  openAssumptions: string[];
  holdout: HoldoutReport;
}

export interface ProjectService {
  readonly projectId: string;
  readonly projectName: string;

  getArchitecture(): Promise<ArchitectureView>;
  listStressors(): Promise<StressorNode[]>;
  listResidues(): Promise<ResidueNode[]>;

  addComponent(input: {
    name: string;
    kind: string;
    responsibilities?: string[];
    techAssumptions?: string[];
  }): Promise<ComponentNode>;

  addStressor(input: {
    name: string;
    category: string;
    novelty: number;
    description: string;
    horizon?: string;
    affects?: string[];
    source?: string;
    split?: string;
  }): Promise<StressorNode>;

  updateStressor(id: string, patch: Record<string, unknown>): Promise<void>;
  deleteStressor(id: string): Promise<void>;
  setAffects(stressorId: string, componentId: string, on: boolean): Promise<void>;

  addResidue(input: {
    name: string;
    intent: string;
    minimalChangeDescription: string;
    appliesToStressors: string[];
    stackFitCitations: string[];
    estimatedCost?: "low" | "med" | "high";
    source?: string;
  }): Promise<ResidueNode>;

  addCoupling(input: {
    fromResidue: string;
    toResidue: string;
    weight: number;
    reason: string;
  }): Promise<void>;

  /** LLM (BYOK): propose architecture edits. Does not persist. */
  proposeArchitecture(instruction: string): Promise<ArchitectureProposal>;
  /** Persist a previously reviewed architecture proposal. */
  acceptArchitecture(proposal: ArchitectureProposal): Promise<{ notes: string; addedComponents: ComponentNode[] }>;
  /** LLM (BYOK): generate candidate stressors. Does not persist. */
  generateStressors(count: number, focus: string[]): Promise<unknown[]>;
  /** LLM (BYOK): propose an attractor + residue. Does not persist. */
  proposeResidue(stressorId: string): Promise<ResidueProposal>;
  /** Persist a previously reviewed residue proposal. */
  acceptResidue(proposal: ResidueProposal): Promise<{ attractor: AttractorNode; residue: ResidueNode }>;

  getMetrics(enabledStressorIds?: string[]): Promise<MetricsView>;
  exportState(): Promise<AnalysisState>;
}
