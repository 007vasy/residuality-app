import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { ProjectService } from "./service.js";
import { parseStressorPatch } from "./validate.js";

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function err(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: `Error: ${message}` }] };
}

/** Build an McpServer exposing the StressForge toolset over one project's service. */
export function createMcpServer(service: ProjectService): McpServer {
  const server = new McpServer({
    name: "stressforge",
    version: "0.1.0",
  });

  server.registerTool(
    "get_architecture",
    {
      title: "Get architecture",
      description: `Return the components and edges of project "${service.projectName}".`,
      inputSchema: {},
    },
    async () => json(await service.getArchitecture()),
  );

  server.registerTool(
    "list_stressors",
    { title: "List stressors", description: "List all stressors in the project.", inputSchema: {} },
    async () => json(await service.listStressors()),
  );

  server.registerTool(
    "list_residues",
    { title: "List residues", description: "List all residues in the project.", inputSchema: {} },
    async () => json(await service.listResidues()),
  );

  server.registerTool(
    "add_component",
    {
      title: "Add component",
      description: "Add a component to the architecture.",
      inputSchema: {
        name: z.string(),
        kind: z.enum(["service", "datastore", "queue", "client", "external", "human", "device", "edge"]),
        responsibilities: z.array(z.string()).optional(),
        techAssumptions: z.array(z.string()).optional(),
      },
    },
    async (args) => json(await service.addComponent(args)),
  );

  server.registerTool(
    "add_stressor",
    {
      title: "Add stressor",
      description: "Add a human-authored stressor. Optionally list component ids it affects (incidence matrix cells).",
      inputSchema: {
        name: z.string(),
        category: z.enum([
          "regulatory", "market", "tech", "human", "adversarial",
          "environmental", "supply-chain", "scale", "time",
        ]),
        novelty: z.number().int().min(1).max(5),
        description: z.string(),
        horizon: z.enum(["now", "1y", "5y"]).optional(),
        affects: z.array(z.string()).optional(),
        split: z.enum(["train", "holdout"]).optional(),
      },
    },
    async (args) => json(await service.addStressor({ ...args, source: "human" })),
  );

  server.registerTool(
    "update_stressor",
    {
      title: "Update stressor",
      description: "Update fields of a stressor by id (name, category, novelty, description, horizon, split).",
      inputSchema: {
        id: z.string(),
        patch: z.record(z.string(), z.unknown()),
      },
    },
    async ({ id, patch }) => {
      try {
        const parsed = parseStressorPatch(patch);
        await service.updateStressor(id, parsed);
        return json({ ok: true });
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "delete_stressor",
    {
      title: "Delete stressor",
      description: "Delete a stressor by id.",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await service.deleteStressor(id);
      return json({ ok: true });
    },
  );

  server.registerTool(
    "set_affects",
    {
      title: "Set incidence cell",
      description: "Turn the incidence-matrix cell (stressor affects component) on or off.",
      inputSchema: {
        stressorId: z.string(),
        componentId: z.string(),
        on: z.boolean(),
      },
    },
    async ({ stressorId, componentId, on }) => {
      await service.setAffects(stressorId, componentId, on);
      return json({ ok: true });
    },
  );

  server.registerTool(
    "add_residue",
    {
      title: "Add residue",
      description: "Add a human-authored residue. Citations must be confirmed stack facts.",
      inputSchema: {
        name: z.string(),
        intent: z.string(),
        minimalChangeDescription: z.string(),
        appliesToStressors: z.array(z.string()).min(1),
        stackFitCitations: z.array(z.string()).min(1),
        estimatedCost: z.enum(["low", "med", "high"]).optional(),
      },
    },
    async (args) => {
      try {
        return json(await service.addResidue({ ...args, source: "human" }));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "add_coupling",
    {
      title: "Add residue coupling",
      description: "Record a human-authored coupling between two residues.",
      inputSchema: {
        fromResidue: z.string(),
        toResidue: z.string(),
        weight: z.number().min(0).max(1),
        reason: z.string().min(1),
      },
    },
    async (args) => {
      try {
        await service.addCoupling(args);
        return json({ ok: true });
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "propose_architecture",
    {
      title: "Propose architecture edits (AI)",
      description:
        "Use the project owner's BYOK key to propose architecture edits from a natural-language instruction. Returns a reviewable proposal; does not mutate the graph.",
      inputSchema: { instruction: z.string() },
    },
    async ({ instruction }) => {
      try {
        return json(await service.proposeArchitecture(instruction));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "accept_architecture",
    {
      title: "Accept architecture proposal",
      description: "Persist a previously reviewed architecture proposal.",
      inputSchema: {
        proposal: z.object({
          kind: z.literal("architecture"),
          summary: z.string(),
          addComponents: z.array(
            z.object({
              name: z.string(),
              kind: z.string(),
              responsibilities: z.array(z.string()),
              techAssumptions: z.array(z.string()),
            }),
          ),
          addEdges: z.array(z.object({ from: z.string(), to: z.string(), kind: z.string() })),
          rejectedEdges: z
            .array(z.object({ from: z.string(), to: z.string(), kind: z.string(), reason: z.string() }))
            .optional(),
          notes: z.string(),
        }),
      },
    },
    async ({ proposal }) => {
      try {
        return json(
          await service.acceptArchitecture({
            ...proposal,
            rejectedEdges: proposal.rejectedEdges ?? [],
          }),
        );
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "generate_stressors",
    {
      title: "Generate stressor proposals (AI)",
      description:
        "Use the project owner's BYOK key to generate candidate stressors. Returns drafts for human review; does not persist them.",
      inputSchema: {
        count: z.number().int().min(1).max(60).optional(),
        focus: z.array(z.enum(["security", "cost", "regulatory", "performance", "safety"])).optional(),
      },
    },
    async ({ count, focus }) => {
      try {
        return json(await service.generateStressors(count ?? 30, focus ?? []));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "propose_residue",
    {
      title: "Propose residue (AI)",
      description:
        "Use the project owner's BYOK key to propose an attractor + residue for one train stressor. Returns a reviewable proposal; does not persist it.",
      inputSchema: { stressorId: z.string() },
    },
    async ({ stressorId }) => {
      try {
        return json(await service.proposeResidue(stressorId));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "accept_residue",
    {
      title: "Accept residue proposal",
      description: "Persist a previously reviewed residue proposal after a human accepts it.",
      inputSchema: {
        proposal: z.object({
          kind: z.literal("residue"),
          stressorId: z.string(),
          attractor: z.object({
            name: z.string(),
            description: z.string(),
            whyDrifts: z.string(),
          }),
          residue: z.object({
            name: z.string(),
            intent: z.string(),
            minimalChangeDescription: z.string(),
            stackFitCitations: z.array(z.string()),
            estimatedCost: z.enum(["low", "med", "high"]),
            sourcePattern: z.string().nullable(),
            appliesToStressors: z.array(z.string()),
          }),
          grounded: z.boolean(),
          ungroundedCitations: z.array(z.string()),
          missingCitations: z.boolean(),
        }),
      },
    },
    async ({ proposal }) => {
      try {
        return json(await service.acceptResidue(proposal));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.registerTool(
    "get_metrics",
    {
      title: "Get diagnostics",
      description:
        "Compute live incidence diagnostics: coupling K, uncovered stressors, ungrounded residues, top-coupled residues, open assumptions, and the train/hold-out split. Optionally pass the enabled stressor ids for a scenario; omit for all-on.",
      inputSchema: { enabledStressorIds: z.array(z.string()).optional() },
    },
    async ({ enabledStressorIds }) => json(await service.getMetrics(enabledStressorIds)),
  );

  server.registerTool(
    "export_state",
    {
      title: "Export analysis JSON",
      description: "Export the project as a portable analysis JSON (architecture, stressors, residues, contagion, coupling diagnostics).",
      inputSchema: {},
    },
    async () => json(await service.exportState()),
  );

  return server;
}

/**
 * Handle one MCP HTTP request in stateless mode (a fresh server+transport per
 * request). Wire this behind the API's per-project token auth at POST /mcp.
 */
export async function handleMcpRequest(
  service: ProjectService,
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody: unknown,
): Promise<void> {
  const server = createMcpServer(service);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, parsedBody);
}
