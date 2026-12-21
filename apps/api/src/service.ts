import type {
  ArchitectureView,
  MetricsView,
  ProjectService,
} from "@stressforge/mcp";
import type {
  ArchitectureProposal,
  AttractorNode,
  ComponentNode,
  AnalysisState,
  ResidueNode,
  ResidueProposal,
  StressorNode,
} from "@stressforge/core";
import { isGrounded } from "@stressforge/core";
import {
  addAttractor,
  addComponent as dbAddComponent,
  addResidue,
  addStressor as dbAddStressor,
  computeProjectMetrics,
  deleteStressor as dbDeleteStressor,
  exportState as dbExportState,
  getComponents,
  getEdges,
  getPrimaryArchitectureId,
  getUserStackFacts,
  listArchitectures,
  listResidues,
  listStressors,
  setAffects as dbSetAffects,
  setCoupling,
  setEdge,
  updateStressor as dbUpdateStressor,
} from "@stressforge/db";
import { deriveAttractorResidue, editArchitecture, generateStressors, type ArchInput, type LlmClient } from "@stressforge/llm";
import type { Config } from "./config.js";
import { llmClientForProject } from "./llm-resolver.js";

/**
 * Concrete ProjectService backed by Neo4j + the project's BYOK key. Shared by
 * the MCP server and the REST/SSE handlers so external agents and the web UI drive
 * the exact same operations. Every mutation broadcasts so collaborators see it live.
 */
export class ApiProjectService implements ProjectService {
  constructor(
    readonly projectId: string,
    readonly projectName: string,
    private readonly cfg: Config,
    private readonly onChange: (resources: string[]) => void,
    /** If provided, LLM ops use this client; otherwise resolved from the project. */
    private readonly llm?: LlmClient,
  ) {}

  private async requireLlm(): Promise<LlmClient> {
    if (this.llm) return this.llm;
    const client = await llmClientForProject(this.projectId, this.cfg);
    if (!client) {
      throw new Error(
        "No BYOK key available for this project. A member must add an Anthropic API key in Settings.",
      );
    }
    return client;
  }

  private async archInput(): Promise<{ input: ArchInput; architectureId: string | null; summary: string }> {
    const architectureId = await getPrimaryArchitectureId(this.projectId);
    const archs = await listArchitectures(this.projectId);
    const primary = archs.find((a) => a.kind === "naive") ?? archs[0];
    const components = architectureId ? await getComponents(architectureId) : [];
    const edges = architectureId ? await getEdges(architectureId) : [];
    const summary = primary?.summary ?? `Architecture for ${this.projectName}`;
    return {
      architectureId,
      summary,
      input: {
        summary,
        businessContext: primary?.businessContext,
        components: components.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          responsibilities: c.responsibilities,
          techAssumptions: c.techAssumptions,
        })),
        edges: edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind })),
      },
    };
  }

  async getArchitecture(): Promise<ArchitectureView> {
    const architectureId = await getPrimaryArchitectureId(this.projectId);
    const archs = await listArchitectures(this.projectId);
    const primary = archs.find((a) => a.kind === "naive") ?? archs[0];
    const components = architectureId ? await getComponents(architectureId) : [];
    const edges = architectureId ? await getEdges(architectureId) : [];
    return {
      architectureId,
      summary: primary?.summary ?? `Architecture for ${this.projectName}`,
      businessContext: primary?.businessContext,
      components,
      edges,
    };
  }

  listStressors(): Promise<StressorNode[]> {
    return listStressors(this.projectId);
  }

  listResidues(): Promise<ResidueNode[]> {
    return listResidues(this.projectId);
  }

  async addComponent(input: {
    name: string;
    kind: string;
    responsibilities?: string[];
    techAssumptions?: string[];
  }): Promise<ComponentNode> {
    const architectureId = await getPrimaryArchitectureId(this.projectId);
    if (!architectureId) throw new Error("Project has no architecture yet");
    const c = await dbAddComponent({ projectId: this.projectId, architectureId, ...input });
    this.onChange(["architecture", "metrics"]);
    return c;
  }

  async addStressor(input: {
    name: string;
    category: string;
    novelty: number;
    description: string;
    horizon?: string;
    affects?: string[];
    source?: string;
    split?: string;
  }): Promise<StressorNode> {
    const s = await dbAddStressor({
      projectId: this.projectId,
      source: input.source ?? "human",
      split: input.split ?? "train",
      ...input,
    });
    for (const cid of input.affects ?? []) {
      await dbSetAffects(this.projectId, s.id, cid, 1);
    }
    this.onChange(["stressors", "metrics"]);
    return s;
  }

  async updateStressor(id: string, patch: Record<string, unknown>): Promise<void> {
    await dbUpdateStressor(this.projectId, id, patch as never);
    this.onChange(["stressors", "metrics"]);
  }

  async deleteStressor(id: string): Promise<void> {
    await dbDeleteStressor(this.projectId, id);
    this.onChange(["stressors", "metrics"]);
  }

  async setAffects(stressorId: string, componentId: string, on: boolean): Promise<void> {
    await dbSetAffects(this.projectId, stressorId, componentId, on ? 1 : null);
    this.onChange(["metrics"]);
  }

  async addResidue(input: {
    name: string;
    intent: string;
    minimalChangeDescription: string;
    appliesToStressors: string[];
    stackFitCitations: string[];
    estimatedCost?: "low" | "med" | "high";
    source?: string;
  }): Promise<ResidueNode> {
    const facts = await getUserStackFacts(this.projectId);
    if (!isGrounded(input.stackFitCitations, facts)) {
      throw new Error("Residue citations must match confirmed stack facts. Add or correct the citations.");
    }
    const residue = await addResidue({
      projectId: this.projectId,
      name: input.name,
      intent: input.intent,
      minimalChangeDescription: input.minimalChangeDescription,
      appliesToStressors: input.appliesToStressors,
      stackFitCitations: input.stackFitCitations,
      estimatedCost: input.estimatedCost,
      integrated: true,
      source: input.source ?? "human",
    });
    this.onChange(["residues", "metrics"]);
    return residue;
  }

  async addCoupling(input: {
    fromResidue: string;
    toResidue: string;
    weight: number;
    reason: string;
  }): Promise<void> {
    const residues = await listResidues(this.projectId);
    const ids = new Set(residues.map((r) => r.id));
    if (!ids.has(input.fromResidue) || !ids.has(input.toResidue)) {
      throw new Error("Coupling endpoints must be existing residue ids");
    }
    if (input.fromResidue === input.toResidue) {
      throw new Error("A residue cannot be coupled to itself");
    }
    await setCoupling(this.projectId, input);
    this.onChange(["residues", "metrics"]);
  }

  async proposeArchitecture(instruction: string): Promise<ArchitectureProposal> {
    const llm = await this.requireLlm();
    const { input } = await this.archInput();
    const edit = await editArchitecture(llm, { arch: input, instruction });
    return {
      kind: "architecture",
      summary: edit.summary,
      addComponents: edit.addComponents,
      addEdges: edit.addEdges,
      rejectedEdges: edit.rejectedEdges,
      notes: edit.notes,
    };
  }

  async acceptArchitecture(
    proposal: ArchitectureProposal,
  ): Promise<{ notes: string; addedComponents: ComponentNode[] }> {
    const { input, architectureId } = await this.archInput();
    if (!architectureId) throw new Error("Project has no architecture yet");

    const nameToId = new Map(input.components.map((c) => [c.name.toLowerCase(), c.id]));
    const added: ComponentNode[] = [];
    for (const c of proposal.addComponents) {
      const created = await dbAddComponent({
        projectId: this.projectId,
        architectureId,
        name: c.name,
        kind: c.kind,
        responsibilities: c.responsibilities,
        techAssumptions: c.techAssumptions,
      });
      added.push(created);
      nameToId.set(c.name.toLowerCase(), created.id);
    }
    const known = new Set([...input.components.map((c) => c.id), ...added.map((c) => c.id)]);
    for (const e of proposal.addEdges) {
      const from = nameToId.get(e.from.toLowerCase()) ?? e.from;
      const to = nameToId.get(e.to.toLowerCase()) ?? e.to;
      if (!known.has(from) || !known.has(to)) {
        throw new Error(`Architecture proposal edge ${e.from} -> ${e.to} has an unknown endpoint`);
      }
      await setEdge(this.projectId, { from, to, kind: e.kind as never });
    }
    this.onChange(["architecture", "metrics"]);
    return { notes: proposal.notes, addedComponents: added };
  }

  async generateStressors(count: number, focus: string[]): Promise<unknown[]> {
    const llm = await this.requireLlm();
    const { input } = await this.archInput();
    const facts = await getUserStackFacts(this.projectId);
    const existing = (await listStressors(this.projectId)).map((s) => s.name);
    return generateStressors(llm, {
      arch: input,
      userStackFacts: facts,
      existingStressorNames: existing,
      focus,
      count,
    });
  }

  async acceptGeneratedStressors(
    generated: {
      name: string;
      category: string;
      novelty: number;
      description: string;
      horizon?: string;
      affects?: string[];
    }[],
  ): Promise<StressorNode[]> {
    const created: StressorNode[] = [];
    for (const g of generated) {
      const s = await dbAddStressor({
        projectId: this.projectId,
        name: g.name,
        category: g.category,
        novelty: g.novelty,
        description: g.description,
        horizon: g.horizon,
        source: "generated",
        split: g.novelty >= 5 ? "holdout" : "train",
      });
      for (const cid of g.affects ?? []) await dbSetAffects(this.projectId, s.id, cid, 1);
      created.push(s);
    }
    this.onChange(["stressors", "metrics"]);
    return created;
  }

  async proposeResidue(stressorId: string): Promise<ResidueProposal> {
    const llm = await this.requireLlm();
    const { input } = await this.archInput();
    const facts = await getUserStackFacts(this.projectId);
    const stressors = await listStressors(this.projectId);
    const stressor = stressors.find((s) => s.id === stressorId);
    if (!stressor) throw new Error(`Stressor ${stressorId} not found`);
    if (stressor.split === "holdout") {
      throw new Error("Hold-out stressors stay unseen while the residue stack is authored. Move it to train first, or test it after freezing residues.");
    }

    const derived = await deriveAttractorResidue(llm, {
      arch: input,
      userStackFacts: facts,
      stressor: {
        id: stressor.id,
        name: stressor.name,
        category: stressor.category,
        description: stressor.description,
      },
    });
    return {
      kind: "residue",
      stressorId,
      attractor: derived.attractor,
      residue: {
        ...derived.residue,
        appliesToStressors: [stressorId],
      },
      grounded: derived.grounded,
      ungroundedCitations: derived.ungroundedCitations,
      missingCitations: derived.missingCitations,
    };
  }

  async acceptResidue(proposal: ResidueProposal): Promise<{ attractor: AttractorNode; residue: ResidueNode }> {
    const facts = await getUserStackFacts(this.projectId);
    if (!proposal.grounded || !isGrounded(proposal.residue.stackFitCitations, facts)) {
      throw new Error("Cannot accept an ungrounded residue. Citations must match confirmed stack facts.");
    }
    const attractor = await addAttractor({
      projectId: this.projectId,
      stressorId: proposal.stressorId,
      name: proposal.attractor.name,
      description: proposal.attractor.description,
      whyDrifts: proposal.attractor.whyDrifts,
    });
    const residue = await addResidue({
      projectId: this.projectId,
      name: proposal.residue.name,
      intent: proposal.residue.intent,
      minimalChangeDescription: proposal.residue.minimalChangeDescription,
      appliesToStressors: proposal.residue.appliesToStressors.length
        ? proposal.residue.appliesToStressors
        : [proposal.stressorId],
      stackFitCitations: proposal.residue.stackFitCitations,
      sourcePattern: proposal.residue.sourcePattern,
      estimatedCost: proposal.residue.estimatedCost,
      integrated: true,
      source: "generated",
    });
    this.onChange(["residues", "attractors", "metrics"]);
    return { attractor, residue };
  }

  async getMetrics(enabledStressorIds?: string[]): Promise<MetricsView> {
    const m = await computeProjectMetrics(this.projectId, enabledStressorIds);
    return {
      N: m.N,
      K: m.K,
      enabledStressorCount: m.enabledStressorCount,
      componentCriticality: m.componentCriticality,
      stressorBlastRadius: m.stressorBlastRadius,
      coupledPairs: m.coupledPairs,
      hotComponents: m.hotComponents,
      coverage: m.coverage,
      uncoveredStressors: m.uncoveredStressors,
      ungroundedResidues: m.ungroundedResidues,
      topCoupledResidues: m.topCoupledResidues,
      openAssumptions: m.openAssumptions,
      holdout: m.holdout,
    };
  }

  exportState(): Promise<AnalysisState> {
    return dbExportState(this.projectId, this.projectName, new Date().toISOString());
  }
}
