---
name: code-review
description: "Review MR/branch changes along two high-signal axes: Spec Alignment (does the implementation match the MR description, linked issues, and specs?) and Runtime Risk & Performance (performance bottlenecks, concurrency/data integrity, blast radius, and security). Explicitly skips code style and linter-level nitpicks to keep reviews fast and actionable."
---

Two-axis, high-signal code review focused on **what static analysis cannot catch**:

1. **Spec Alignment (需求一致性)**: Does the implementation faithfully satisfy the MR title/description, linked issues, or repo spec without missing requirements, logic deviations, or unintended scope creep?
2. **Runtime Risk, Performance & Blast Radius (性能、运行风险与影响面)**: Could this change introduce performance regressions, concurrency/data-integrity bugs, broken callers, or security flaws?

## Out of Scope (Skip to Keep Review Fast)

Do **not** report or spend exploration turns on:
- Formatting, indentation, import ordering, or comment style.
- Subjective naming preferences or Fowler-style refactoring/code-smell nitpicks (e.g., Middle Man, Feature Envy, Primitive Obsession) unless they directly cause a concrete bug, resource leak, or maintainability/correctness hazard in the changed behavior.
- Issues already enforced by compilers, type-checkers, or linters.

## Process

### 1. Triage the Diff First

Review the changed-file manifest provided by the host and inspect key diffs using the read-only Git tools (`git_diff`, `git_log`, `git_show`) and repo tools (`read`, `grep`, `find`, `ls`).

- **Fast Path (No Subagents)**: If the change is small (e.g. a few localized edits) or touches only docs, comments, or trivial config, complete both checks directly in the main context and call `submit_review` early.
- **Parallel Two-Axis Path**: If the change is substantial or touches core business logic, database/SQL/migrations, concurrency/caching, external I/O, auth, or shared interfaces, spawn up to **2 parallel read-only subagents** via `subagent` so each axis investigates with a clean context.

### 2. Axis 1 — Spec Alignment (需求一致性)

Use the MR title/description and linked issue context injected by the host first. If the change references a spec document under `docs/` or `specs/`, read only the relevant section via `read`.

Check and report concrete discrepancies:
- **Missing or partial requirements**: Acceptance criteria, edge cases, or error paths asked for in the MR/issue/spec that are absent or half-implemented.
- **Logic mismatch**: Code that compiles and looks plausible but behaves differently from what the requirement specifies (e.g. inverted conditions, wrong boundary, wrong default/state transition).
- **Unintended scope creep**: Behavioral changes outside the stated goal that could surprise users or callers.

If no MR description, issue, or spec is available, skip Axis 1 cleanly rather than guessing intent.

### 3. Axis 2 — Runtime Risk, Performance & Blast Radius (性能、运行风险与影响面)

Focus exploration on the highest-risk files in the diff:

- **Performance & Resource Management**:
  - Queries, RPCs, or expensive I/O executed inside loops (N+1 patterns).
  - Unbounded queries, missing pagination/limits, full-table scans, or new hot-path queries without matching index considerations.
  - Blocking I/O on hot paths, excessive memory/buffer allocation, lock contention, or missing timeouts, context propagation, cancellation, or resource cleanup (`Close`/defer/connection leaks).
- **Correctness, Concurrency & Data Integrity**:
  - Race conditions, shared mutable state without synchronization, or non-idempotent retries.
  - Transaction boundary mistakes, partial-failure states without rollback/compensation, or swallowed errors.
  - Nil/empty/overflow/timezone/encoding boundary bugs.
- **Blast Radius & Compatibility**:
  - Use `grep` and `git_show` to inspect callers/consumers of modified functions, APIs, schemas, or config keys; flag silent behavioral breaks or backward-incompatible changes.
- **Security**:
  - Auth/authz bypasses, injection risks (SQL/command/path traversal), unsafe deserialization, or sensitive data/secret exposure.

### 4. Deduplicate & Submit

Aggregate findings from both axes (deduplicating overlapping issues), keep **only evidence-backed defects introduced by this diff**, and submit via `submit_review`:
- Assign `category` using one of: `需求一致性`, `性能风险`, `逻辑缺陷`, `影响面风险`, `安全`.
- Assign `priority` strictly (`P0` catastrophic/data loss, `P1` serious bug/perf outage/security, `P2` moderate defect/edge case, `P3` minor real risk — never use `P3` for style nitpicks).
- Cite exact `file:line`, concrete trigger condition & impact, and an actionable fix.
