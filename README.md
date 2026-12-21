# StressForge — Resilient Architecture & Risk Simulator

Open-source, self-hostable tool to **stress-test architecture thinking**. Model your system as components, throw a diverse set of **stressors** at it, and **toggle them on and off to watch diagnostics recompute live** — which components light up, how coupled the system is (K), which stressors are uncovered, which residues are ungrounded, and how a frozen residue stack fares against a hold-out split.

Backed by **Neo4j** (an incidence matrix is naturally a graph). Bring your own LLM key (**BYOK**) to have an AI assistant generate stressors, derive mitigations, and edit the architecture — or drive the whole thing from **Claude Code / Claude Desktop via the built-in MCP server**. Teams collaborate on multiple architectures with live updates.

```bash
git clone https://github.com/007vasy/residuality-app.git stressforge && cd stressforge
cp .env.example .env
# set a real APP_ENCRYPTION_KEY:  openssl rand -hex 32
docker compose up --build
# → web UI at http://localhost:8080   ·   Neo4j browser at http://localhost:7475 (mapped)
```

Register an account, create a project, click **Seed demo** to load an example, open the **Matrix** tab, and start toggling stressors.

---

## Public-only foundation

StressForge is an **original** tool — original UI, code, naming, and flow. Its *method* digitises ideas that are **publicly documented** in complexity science and software-architecture research:

- **Incidence / adjacency matrices** and their row/column analysis
- **Kauffman-style coupling** (average coupling `K` on an incidence matrix)
- **Attractors** and network dynamics
- **Stressor simulation** (random simulation of environmental perturbations) and **contagion / coupling analysis**
- **Naive vs. resilient** architecture comparison and an empirical **hold-out** test (train stressors author the residue stack; hold-out stressors stay unseen until the stack is frozen)

The concrete public sources are listed in [`PUBLIC-SOURCES.md`](./PUBLIC-SOURCES.md), the most accessible being B. O'Reilly, *["An Introduction to Residuality Theory," Procedia CS 170 (2020)](https://www.sciencedirect.com/science/article/pii/S1877050920305585)*.

**What StressForge deliberately does NOT do:** it does not reproduce text, diagrams, private examples, or philosophical material that appears only in paid books or workshops. All bundled examples are generic or of the publicly-shared "coupon banner" / "car-charging" style. See the [Public-Only Policy in CONTRIBUTING.md](./CONTRIBUTING.md#public-only-policy).

> This project is inspired by public research; it is not affiliated with or endorsed by any author or company. "Residuality" is not used as the product name or in-app terminology — only as an academic citation.

## Glossary (generic terminology used in-app)

| Term | Meaning |
|---|---|
| **Component** | A part of your architecture (service, datastore, client, device, external, …). |
| **Stressor** | Any external event that could perturb the system — technical, regulatory, market, human, adversarial, environmental, supply-chain, scale, time. Diversity is the point. |
| **Attractor** | The *business* state the system drifts into under a stressor if you do nothing. |
| **Resilient element** (residue) | The minimal architectural change that lets the business survive an attractor. |
| **Incidence matrix** | Stressor × component: a cell is "1" if the stressor hits the component. Rows/columns reveal blast radius and criticality. |
| **Coupling (K)** | Two components are coupled if a single stressor hits both (or an architecture edge joins them). Average coupling per component. A descriptive graph number, not a grade. |
| **Hold-out split** | Stressors marked `train` are used while residues are authored. Stressors marked `holdout` stay unseen until the residue stack is frozen, then test whether those residues still apply. |
| **Diagnostics** | Raw, falsifiable lists: uncovered stressors, ungrounded residues, top-coupled residues, open assumptions, hold-out gaps. |

## Four modes + a public gallery

StressForge stress-tests any system, not just software. Every project has a **domain**:

- **Software architecture** — services, datastores, integrations.
- **Company / enterprise** — value chain, functions, dependencies.
- **Country / national** — illustrative thought experiments about institutions, sectors, and critical dependencies. Not forecasts.
- **Planetary / habitat** — illustrative thought experiments about life-support, governance, and ecology. Not predictive models.

It ships with **curated public examples** across these modes — software and company sketches, plus country and planetary **thought experiments** (Hungary, Australia, USA, China, Argentina; Earth, a hypothetical Mars city-state, an O'Neill cylinder, and a generational ship). Each is an illustrative stress sketch, not a predictive model. The whole gallery is **public and read-only without any login**; sign in (email, or Google / X on production deployments) only to create and edit your own. A cross-example **stressor library** aggregates every distinct stressor for reuse.

> The country/planet examples are thought experiments about an operating model, not political advocacy or forecasts. Mitigations are written as "the kind of control that *would* need to exist" and flagged as gaps where no such control is publicly established — see [`PUBLIC-SOURCES.md`](./PUBLIC-SOURCES.md) and the [Public-Only Policy](./CONTRIBUTING.md#public-only-policy).

## Features

- **Interactive incidence matrix** — the centerpiece. Toggle a stressor and diagnostics recompute live: per-component criticality (heat), coupling K, uncovered stressors, hold-out gaps.
- **Live architecture graph** — nodes sized/coloured by live criticality; hotspots highlighted.
- **Human-first authoring** — add stressors and residues yourself. `"human"` is a first-class source.
- **BYOK AI proposals** — with your own key: generate candidate stressors, propose an attractor + residue, and propose architecture edits. Nothing is saved until a human reviews and accepts. Residues whose citations are not confirmed stack facts are flagged and cannot be accepted.
- **Hold-out split** — mark stressors as train or hold-out. Residues are authored against train stressors; hold-out stressors test the frozen stack.
- **MCP server** — drive the same operations from Claude Code / Desktop; changes appear live in the web UI.
- **Multi-user collaboration** — email/password auth, project roles (owner/editor/viewer), WebSocket live updates.
- **Portable analysis JSON** import/export.
- **One-command deploy** — `docker compose up` brings up Neo4j + API + web.

## Using the MCP server (Claude Code)

Open a project → **Settings** → **MCP server access** → *Create token* (shown once). Then:

```bash
claude mcp add stressforge --transport http \
  http://localhost:8080/mcp \
  --header "Authorization: Bearer <token>"
```

## BYOK

Add your Anthropic API key under a project's **Settings**. It's encrypted at rest (AES-256-GCM using `APP_ENCRYPTION_KEY`) and never returned to the browser.

## Architecture

```
apps/
  api/    Fastify — REST + SSE + WebSocket + mounted MCP endpoint (/mcp)
  web/    React + Vite — matrix, graph, metrics, stressor board, settings
packages/
  core/   Zod schema + compute engine (coupling K, contagion, incidence, hold-out), unit-tested
  db/     Neo4j driver, constraints, Cypher queries, demo seed
  llm/    Provider-agnostic Claude client + prompts
  mcp/    MCP server + tools
```

## Deploy publicly

**VM + Caddy:** `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build` runs Neo4j + API + web behind automatic HTTPS, with optional Google / X sign-in. See [`deploy/README.md`](./deploy/README.md).

**GCP (cost-minimised demo):** one Cloud Run service + Neo4j Aura Free, scale-to-zero, abuse controls (rate limits, optional invite-only registration, project caps). See [`deploy/cloud-run/README.md`](./deploy/cloud-run/README.md).

### Public demo hardening (recommended)

| Control | Env | Demo default |
|---|---|---|
| Scale to zero | `MIN_INSTANCES=0` | ~$0 idle on Cloud Run |
| Single instance | `MAX_INSTANCES=1` | Correct WS + in-memory rate limits |
| Registration | `ALLOW_REGISTRATION` / `REGISTRATION_INVITE_CODE` | Invite or closed |
| Project cap | `MAX_PROJECTS_PER_USER` | `5` |
| Rate limits | `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`, `AI_RATE_LIMIT_MAX` | 300 / 20 / 10 per IP per minute |
| LLM cost | BYOK + `DEFAULT_LLM_MODEL=claude-haiku-4-5` | Host does not pay Anthropic |

Report security issues via [SECURITY.md](./SECURITY.md).

## Development

```bash
pnpm install
pnpm -r build
pnpm -r test
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the local Neo4j and dev-server instructions — and the Public-Only Policy every contribution must follow.

## License

Apache-2.0 — see [LICENSE](./LICENSE).
