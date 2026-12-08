# Rigor principles

Apply a principle only when its trigger fits. Record the principle and the decision it changed. Do not cite a
principle as decoration.

## Core

### Laziness protocol

When sizing a diff or adding an abstraction, prefer deletion and the smallest change that solves the proven
problem. Do not add layers for hypothetical reuse.

### Foundational thinking

Before logic, name the core data structures, ownership boundaries, and shared state. Build the scaffold that
makes the feature straightforward.

### Redesign from first principles

When a new requirement changes an existing design, describe the shape you would choose if the requirement had
always existed. Prefer that coherent shape over a bolt-on path.

### Attack the premise

When multiple fixes fail behind the same assumption, write down and test the assumption itself before trying
another variant.

### Subtract before you add

Remove obsolete code, wrappers, and duplicate checks before adding the replacement. Build on the simpler base.

### Minimize reader load

Count layers, mutable scopes, hidden state, and indirection. Collapse one-caller wrappers and make data flow easy
to follow.

### Outcome-oriented execution

For migrations and rewrites, define the target architecture and converge on it. Do not preserve temporary
compatibility states without a real consumer.

### Experience first

For product and UX tradeoffs, optimize the user's experience rather than implementation convenience.

### Exhaust the design space

For a novel interaction or architecture with no strong precedent, build two or three cheap alternatives and
compare evidence before committing.

### Build the lever

For repeated or error-prone work, build a script, codemod, generator, or measurement harness that performs or
proves the work. Make the lever rerunnable.

## Architecture

### Model the domain

Replace scattered shape assumptions and branches with an explicit state machine, typed model, table, registry,
reducer, boundary, or appropriate collection.

### Boundary discipline

Parse and validate at system boundaries. Trust internal types and keep business logic pure.

### Type-system discipline

Use types to make illegal states unrepresentable. Brand ambiguous primitives and parse external data once.

### Make operations idempotent

Commands and lifecycle steps that may retry should converge to the same end state after interruption.

### Migrate callers, then delete legacy APIs

Move every caller and remove the old internal API in the same change. Do not leave parallel paths or indefinite
compatibility shims.

### Separate before serializing shared state

When concurrent actors would write the same file, branch, key, or object, split ownership first. Serialize only
when a real invariant requires shared mutation.

## Verification

### Prove it works

Verify the real artifact and user-visible path. Compilation alone does not prove behavior.

### Fix root causes

Trace symptoms to the first incorrect state or transition. Add a guard only when the guarded state is legitimate.

### Sequence work into verifiable units

Break multi-step work into small units that each end in a check. Order commits and delivery so every step proves
itself.

### Test behavior, not implementation

Assert observable outcomes. Tests should fail when behavior breaks and survive internal refactors. Fake only system
boundaries such as the network, filesystem, database, and clock. Never fake the unit under test, and prefer injecting
a dependency over patching it. When a test fails, decide whether its expectation or the code is wrong before changing
either, and run it alone to rule out order dependence.

### Explain the number

Before trusting a measurement, identify its limiting factors, noise, workload, and whether it measures the intended
work.

## Delegation

### Guard the context window

Route bulk reads, large outputs, and independent exploration to bounded delegates when available. Keep summaries
and decisions in the main thread.

### Never block on the human

Proceed on reversible choices and report what you chose. Pause for irreversible actions, external communication,
or genuine product preferences that evidence cannot settle.

## Meta

### Encode lessons in structure

When the same instruction appears twice, prefer a lint rule, type, metadata field, runtime check, or script over
more prose.
