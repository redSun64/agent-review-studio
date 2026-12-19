---
name: code-review
description: "Review MR/branch changes along two high-signal axes for AI-native teams: Spec Alignment (does the implementation match the MR description, linked issues, and specs?) and Architecture, Runtime Risk & Performance (duplication/layer violations, guardrail erosion, performance bottlenecks, concurrency/data integrity, blast radius, and security). Explicitly skips code style and linter-level nitpicks."
---

Two-axis, high-signal code review focused on **architecture integrity and what static analysis cannot catch**:

1. **Spec Alignment (需求一致性)**: Does the implementation faithfully satisfy the MR title/description, linked issues, or repo spec without missing requirements, logic deviations, or unintended scope creep?
2. **Architecture, Runtime Risk & Performance (架构设计、性能与运行风险)**: Could this change introduce architectural drift, duplicate wheels, weakened guardrails/tests, performance regressions, concurrency/data-integrity bugs, broken callers, or security flaws?

## Out of Scope (Skip to Keep Review Fast)

Do **not** report or spend exploration turns on:
- Formatting, indentation, import ordering, or comment style.
- Subjective naming preferences or Fowler-style refactoring/code-smell nitpicks unless they directly cause a concrete bug, architectural boundary violation, resource leak, or maintainability/correctness hazard in the changed behavior.
- Issues already enforced by compilers, type-checkers, or linters.
- Exceptions explicitly listed in `团队已确认的审查记忆`.

## Process

### 1. Triage the Diff First

Review the changed-file manifest, any red-zone alerts, and confirmed team memories provided by the host, then inspect key diffs using read-only Git tools (`git_diff`, `git_log`, `git_show`) and repo tools (`read`, `grep`, `find`, `ls`).

- **Fast Path (No Subagents)**: If the change is small (a few localized edits) or touches only docs, comments, or trivial config, complete both checks directly in the main context and call `submit_review` early.
- **Parallel Two-Axis Path**: If the change is substantial or touches core business logic, database/SQL/migrations, concurrency/caching, external I/O, auth, or shared interfaces, spawn up to **2 parallel read-only subagents** via `subagent` so each axis investigates with a clean context.

### 2. Axis 1 — Spec Alignment (需求一致性)

Use the MR title/description and linked issue context injected by the host first. If the change references a spec document under `docs/` or `specs/`, read only the relevant section via `read`.

Check and report concrete discrepancies:
- **Missing or partial requirements**: Acceptance criteria, edge cases, or error paths asked for in the MR/issue/spec that are absent or half-implemented.
- **Logic mismatch**: Code that compiles and looks plausible but behaves differently from what the requirement specifies (inverted conditions, wrong boundary, wrong default/state transition).
- **Unintended scope creep (范围蔓延)**: Unrelated refactors or behavioral changes outside the stated goal that could surprise users or callers.

If no MR description, issue, or spec is available, skip Axis 1 cleanly rather than guessing intent.

### 3. Axis 2 — Architecture, Vibe Coding Anti-Patterns, Runtime Risk & Security

Focus exploration on the highest-risk files in the diff:

- **Architecture & AI-Generated Code Anti-Patterns (架构设计与 AI 编码反模式)**:
  - **Duplicate Wheels (重复造轮子)**: When new helper functions, utilities, clients, or common components are introduced, use `grep`/`find` across `pkg/`, `internal/`, `common/`, `utils/`, `lib/` to check whether an equivalent implementation already exists.
  - **Layer / Boundary Violations (架构越界)**: Flag cross-layer shortcuts (e.g., handlers querying DB directly, low-level packages importing business layers, bypassing domain state machines/services, or cyclic dependencies).
  - **Guardrail & Test Erosion (护栏退化)**: Carefully inspect deletions or weakenings in `*_test.*`, `*.spec.*`, CI workflows, auth/validation middleware, or error-handling blocks; flag weakened assertions, skipped tests, or swallowed errors introduced to make checks pass.
- **Performance & Resource Management**:
  - Queries, RPCs, or expensive I/O inside loops (N+1 patterns).
  - Unbounded queries, missing pagination/limits, full-table scans, or hot-path queries without matching index considerations.
  - Blocking I/O on hot paths, lock contention, missing timeouts/cancellation, or resource leaks (`Close`/defer/connection leaks).
- **Correctness, Concurrency & Data Integrity**:
  - Race conditions, shared mutable state without synchronization, non-idempotent retries.
  - Transaction boundary mistakes, partial-failure states without rollback/compensation, nil/empty/overflow/timezone/encoding boundary bugs.
- **Blast Radius & Compatibility**:
  - Use `grep` and `git_show` to inspect callers/consumers of modified functions, APIs, schemas, or config keys; flag silent behavioral breaks or backward-incompatible changes.
- **Security**:
  - Auth/authz bypasses, injection risks (SQL/command/path traversal), unsafe deserialization, hardcoded secrets, or unverified/suspicious new dependencies.

### 4. Deduplicate & Submit

Aggregate findings from both axes (deduplicating overlapping issues), keep **only evidence-backed defects introduced by this diff**, and submit via `submit_review`:
- Include optional `arch_summary`: 2–4 concise Chinese bullets summarizing changed modules/layers, API/schema/dependency changes, and any scope creep so a human reviewer can grasp the architecture impact in 30 seconds.
- Assign `category` using one of: `架构设计`, `需求一致性`, `性能风险`, `逻辑缺陷`, `影响面风险`, `安全`.
- Assign `priority` strictly and conservatively: `P0` catastrophic/data loss, `P1` serious reproducible bug/perf outage/security issue, `P2` moderate defect with a concrete trigger and impact, `P3` minor real risk — never use `P2` for speculative, style, or low-impact suggestions, and never use `P3` for style nitpicks.
- Cite exact `file:line`, concrete trigger condition & impact, and an actionable fix.
