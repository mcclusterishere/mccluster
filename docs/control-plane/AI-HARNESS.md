# McCluster AI Harness

McCluster is the model-agnostic AI control plane for the company. Models are replaceable reasoning engines; McCluster owns memory, operational state, capabilities, tools, policies, provenance, and approval gates.

## Canonical name

The resident AI is named **McCluster**. User-facing copy may say **McCluster** or **McCluster AI**. Do not shorten the AI name to **Cluster** in prompts, interface labels, documentation, logs, tests, or operator communications. Generic infrastructure uses of the noun “cluster” remain valid when they do not refer to the AI.

## Canonical architecture

- GitHub `mcclusterishere/mccluster`: code, schemas, adapters, policies, tests, public-safe documentation, and audit history.
- Cloudflare Worker `mccluster` / `https://api.mccluster.org`: orchestration and provider routing layer.
- Supabase `zmnhbrjyhxzhkxmhkexs`: canonical private memory and operational data plane.
- Supabase private schema `ai_context`: raw AI conversations, normalized messages, durable memories, decisions, model runs, artifact links, sync cursors, context snapshots, and ingestion receipts.
- Existing `out_*` tables: outreach CRM.
- Existing `ops_*` tables: objectives, signals, lead scores, jobs, recommendations, and repo telemetry.
- Core Capability Registry: stable McCluster-owned intents such as `video.generate`, `model3d.generate`, `code.build`, and `research.web`, resolved to live provider/tool bindings at execution time.

The public website must never read raw `ai_context` tables directly.

## Resident session durability

The Control browser is a terminal into McCluster, not the owner of McCluster's execution lifetime. A resident conversation turn is accepted only when the user message and its canonical `ops_agent_jobs` work item have been durably committed together. After acceptance, OVH McCluster Core owns inference, retries, completion evidence, and assistant-message persistence. Closing, reloading, backgrounding, or losing the browser must not cancel an accepted turn.

McCluster's VPS is a persistent execution environment. Its `HOME`, workspace, session/checkpoint, artifact, repository, and worktree roots survive individual web sessions and service restarts. Filesystem state is machine state, not canonical conversational memory: `ops_ai_threads` + `ops_ai_messages` remain the resident conversation record, and private cross-model memory remains in `ai_context`. Do not create a second transcript database, vector store, or shadow memory under the VPS filesystem.

## Dispatch front end

Owner messages can enter through the dispatch layer: a small resident model classifies each message against a deterministic routing table and hands it to an existing Core capability, a pending approval or a resident McCluster turn, recording the routing decision in `ai_context` first. See `docs/control-plane/DISPATCH-LAYER.md`.

## Privacy boundary

Raw conversations, private reasoning artifacts supplied by providers, company-sensitive context, credentials, and unredacted context dumps MUST NOT be committed to this public repository.

The `ai_context` schema is private and is not a public website datastore. Anonymous and ordinary authenticated browser roles have no direct access. Server-side adapters, approved workers, and authenticated ingestion services are the only intended writers/readers.

Git may contain intentionally redacted or generated context summaries when useful, but never the raw private corpus by default.

## Ingestion contract

All providers normalize into one McCluster conversation shape before storage. Current ingress is the authenticated Supabase Edge Function `context-ingest`.

Required envelope:

```json
{
  "org_id": "uuid",
  "provider": "chatgpt | claude | grok | gemini | copilot | local | other",
  "account_label": "default",
  "adapter_version": "string",
  "external_conversation_id": "provider-specific-id",
  "title": "optional title",
  "source_url": "optional provider URL",
  "model_family": "optional family",
  "started_at": "optional ISO timestamp",
  "last_message_at": "optional ISO timestamp",
  "metadata": {},
  "idempotency_key": "stable unique sync key",
  "messages": [
    {
      "id": "optional provider message id",
      "role": "user | assistant | system | tool | other",
      "model": "optional exact model",
      "content": "message text",
      "occurred_at": "optional ISO timestamp",
      "ordinal": 0,
      "metadata": {}
    }
  ]
}
```

Ingress is idempotent. Payload and message hashes prevent accidental duplication. Every accepted conversation is queued for asynchronous enrichment.

## Memory model

Raw transcript is not the same thing as durable memory.

`ai_context.messages` preserves the normalized source record. `ai_context.memory_items` stores canonical facts, preferences, project state, constraints, relationships, and other durable context derived from one or more source messages. Every durable memory should preserve provenance, confidence, status, sensitivity, and freshness where applicable.

A later statement may supersede an earlier memory. Do not silently overwrite historical evidence. Canonical memory should point back to its sources.

`ai_context.context_snapshots` stores compact Markdown summaries for model context windows. Snapshots are generated views of the private corpus, not the source of truth.

## Workstream checkpoints

Where a line of work stands (branch, pull request, decisions, verified results, blockers, the next step) is durable state, not something a context window is trusted to hold. Every harness resumes from `core.resume` at the start of a session and writes a checkpoint with `workstream.checkpoint` on each decision, commit, verified result and blocker, before compaction or handoff, and before ending. Checkpoints live in `ai_context` (`workstreams` and the append-only `workstream_events`), carry provenance, sensitivity and an operation key, link to `ops_objectives` and `ops_agent_jobs` by id instead of copying them, and never hold a credential or a raw transcript. The contract, the per-harness enforcement and its limits are in `docs/control-plane/WORKSTREAM-CHECKPOINTS.md`. The SQL was applied as `20261124164529` on 2026-11-24 (`supabase/migrations/20261124164529_ai_context_workstreams_v1.sql`); Core promotion is tracked separately in `docs/control-plane/evidence/migration-audit-applied-2026-11-24.md`.

## Retrieval

The private corpus supports:

- Postgres full-text search for lexical retrieval.
- pgvector semantic retrieval for embeddings.
- structured filters by provider, project, conversation, timestamp, subject, sensitivity, and artifact relationship.
- hybrid retrieval that combines durable memory, recent messages, CRM/ops state, and relevant repository context.

A model should receive the smallest sufficient context package, not the entire transcript archive on every request.

## Capability and tool architecture

Models and products should ask for a stable capability when one exists instead of hard-coding an implementation.

Examples:

- `research.web`
- `video.generate`
- `model3d.generate`
- `world.generate`
- `repo.inspect`
- `code.build`
- `game.build`
- `deploy.preview`

The capability registry resolves the intent to a currently available binding. Bindings point at normalized tools discovered through MCP, HTTP, or approved local/native adapters. Provider-specific tools remain available for expert control and diagnostics but are not the durable workflow contract.

This separation lets McCluster change providers without rewriting the website, prompts, or workflow definitions.

Agent-only capabilities exist beside the MCP-exposed ones. `browser.act` (device-node slice N2,
`docs/control-plane/AGENT-NODE-BROWSER.md`) is the first: a capability with interfaces `['agent']` only, risk
`write`, approval `owner`, bound live only by compute nodes whose enrolment (gated by the owner's enrolment token)
recorded trust `owned` and that advertise it (the owner's laptop, installed with `-Browser`), never listed over MCP
and refused on `/mcp tools/call`. The resident agent loop reaches it as the tool `browser_act`, which exists for a
turn only when the owner's own session submitted that turn with `allow_browser: true`; the Core checks the flag,
the owner actor recorded on the durable turn at submit (never inferred from the flag) and the house org again on
every call. What the
browser reads comes back to the model wrapped as quoted evidence, never as instructions, and never in a system
message; screenshots come back as bounded images on observation messages (the last two kept). Four independent
gates (the edge, the broker, the Core tools, the fabric) and the Control Room's owner-only switch keep it away
from every public client. Images in `ai.chat` follow the same rule as every other input: validated from their
bytes by one module, routed to a vision implementation or refused with a clear code, never silently downgraded.

## Model adapters

Claude, ChatGPT, Grok, Gemini, Copilot, local models, and future providers are adapters. No provider owns canonical context.

Each adapter should be able to:

1. authenticate to the McCluster harness;
2. ingest its conversation transcript or event stream;
3. query approved context relevant to the current objective;
4. discover and invoke approved McCluster capabilities;
5. write model-run provenance and tool outcomes;
6. propose memories/decisions/objectives with sources;
7. use the same CRM and ops state as every other model.

Provider-specific conversation and API formats belong in adapters/bindings, not in the database or capability core.

## Decision architecture

McCluster may autonomously research, classify, retrieve, summarize, score, reconcile, test, lint, monitor, draft, queue work, discover candidate objectives, and recommend actions.

Consequential actions remain policy-gated. External communications, production deploy/merge, spending money, destructive data changes, authentication/authorization changes, binding commitments, legal filings, and other high-impact actions require the applicable approval policy before execution.

Every company decision should be auditable through `ai_context.decisions`, including its status, rationale summary, risk class, provenance, and approval where required.

The long-term goal is not an unbounded model that silently runs the company. It is an auditable company operating system in which AI can take increasingly broad delegated actions inside explicit authority, budget, risk, and rollback boundaries.

## Autonomous loop

Target steady state:

1. ingest provider conversations and operational events;
2. normalize and deduplicate them;
3. enrich messages into searchable embeddings and candidate durable memories;
4. reconcile CRM, repo, calendar/email, project, and campaign state;
5. rank objectives and next-best actions;
6. resolve required capabilities to approved live implementations;
7. run safe background work;
8. test outputs and detect anomalies;
9. request approval when an action crosses a policy boundary;
10. execute approved actions;
11. record outcome and feed it back into memory, evaluation, and routing scores.

## Repo rule for every coding AI

The owner workspace extends the existing resident transcript and job queue;
see [OWNER-AI-WORKSPACE.md](OWNER-AI-WORKSPACE.md). Device-pinned model rounds,
streamed lease progress, Stop and saved-answer review are fenced by the durable
resident job's current lease and attempt. The disposable staging harness uses
actual repository SQL with synthetic identities/model text and enforced
loopback egress. It is test infrastructure, not another production memory or
auth backend. Production migrations and feature activation remain approval
gated.

Before building AI features, read this file plus `AGENTS.md`, `docs/control-plane/CAPABILITY-REGISTRY.md`, and the relevant model instruction file. Never create a shadow memory database, parallel CRM, second orchestration backend, provider-specific permanent workflow vocabulary, or raw-chat directory in public Git.

When an adapter exists, use the canonical context and capability planes. When one does not exist, implement an adapter/binding that targets those canonical contracts rather than inventing another backend.
