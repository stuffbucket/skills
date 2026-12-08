# Concept continuum and review paths

The design concepts sit on two axes. The stage axis is the order of perception, from fast and automatic (System 1)
to slow and deliberate (System 2). The band axis is how directly a concept can be built.

## Bands

| Band | What it is | How to use it | How it fails |
| --- | --- | --- | --- |
| Goal | An outcome that emerges from the whole design | Evaluate it last; trace a shortfall to concepts you can change | Treated as a feature ("add delight") instead of a result |
| Principle | A policy realized through many decisions | Apply it while choosing; verify it across every screen | Applied to one element and declared done |
| Relational | A buildable property that exists only relative to other elements or moments | Build it against its neighbors; check it in the whole layout or journey | Built in isolation, where it has no meaning (one standout on a screen of standouts) |
| Direct | A measurable property of one element or interaction | Set it and measure it | Optimized while the decision or goal it serves is wrong |

Generation implements the relational and direct concepts and follows the principles. Evaluation measures the direct
ones, checks the relational ones in context, verifies the principles across the design, and judges the goals from the
whole. A goal that fails is never fixed directly: find the relational, direct, or principle concept underneath it.

## Index

| Concept | Stage | Band | File |
| --- | --- | --- | --- |
| Aesthetic-usability effect | 1 Seen | Goal | `perception.md` |
| Law of Prägnanz | 1 Seen | Principle | `perception.md` |
| Law of proximity | 1 Seen | Relational | `perception.md` |
| Law of similarity | 1 Seen | Relational | `perception.md` |
| Law of common region | 1 Seen | Relational | `perception.md` |
| Law of uniform connectedness | 1 Seen | Relational | `perception.md` |
| Von Restorff effect | 1 Seen | Relational | `perception.md` |
| Selective attention | 2 Attended | Principle | `attention.md` |
| Fitts's law | 2 Attended | Direct | `attention.md` |
| Doherty threshold | 2 Attended | Direct | `attention.md` |
| Flow | 2 Attended | Goal | `attention.md` |
| Goal-gradient effect | 2 Attended | Relational | `attention.md` |
| Working memory | 3 Remembered | Principle | `memory.md` |
| Miller's law | 3 Remembered | Direct | `memory.md` |
| Chunking | 3 Remembered | Relational | `memory.md` |
| Serial position effect | 3 Remembered | Relational | `memory.md` |
| Peak-end rule | 3 Remembered | Relational | `memory.md` |
| Zeigarnik effect | 3 Remembered | Principle | `memory.md` |
| Cognitive load | 3 Remembered | Goal | `memory.md` |
| Mental model | 4 Judged | Goal | `judgment.md` |
| Jakob's law | 4 Judged | Principle | `judgment.md` |
| Hick's law | 4 Judged | Direct | `judgment.md` |
| Choice overload | 4 Judged | Principle | `judgment.md` |
| Cognitive bias | 4 Judged | Principle | `judgment.md` |
| Paradox of the active user | 4 Judged | Principle | `judgment.md` |
| Occam's razor | 5 Reasoned | Principle | `reasoning.md` |
| Pareto principle | 5 Reasoned | Principle | `reasoning.md` |
| Parkinson's law | 5 Reasoned | Principle | `reasoning.md` |
| Postel's law | 5 Reasoned | Direct | `reasoning.md` |
| Tesler's law | 5 Reasoned | Principle | `reasoning.md` |

## Links

Each concept entry ends with a **Follow** line: the concepts a review checks next when that concept is implicated.
Links run in both directions along the stages. Forward links ask what an early failure causes downstream; backward
links ask which earlier stage a late failure comes from. Prefer the backward link when repairing, because the earliest
failing stage is fixed first.

Three concepts are hubs, reached from many others:

- **Choice overload** is reached from aesthetic-usability, Prägnanz, flow, Miller's law, Jakob's law, mental model,
  Postel's law, and Tesler's law, and leads to Hick's law, Fitts's law, and the Doherty threshold. Many problems
  surface as "too many decisions"; the remedies are in counting, reaching, and answering.
- **Cognitive load** collects the memory and decision costs; its check is a count of failures under working memory,
  chunking, choice overload, and mental model.
- **Mental model** collects mismatches with expectation; it leads to Jakob's law, the paradox of the active user,
  cognitive bias, and Tesler's law.

## Review paths

Start from the symptom, follow the path until a relational or direct concept explains the evidence, then fix that.

| Symptom | Path |
| --- | --- |
| "Looks great, but people get stuck" | aesthetic-usability, flow, choice overload, Hick's law, Fitts's law |
| "Nobody notices the main action" | Von Restorff effect, selective attention, serial position effect, Fitts's law |
| "It feels cluttered" | Prägnanz, proximity, common region, chunking, Occam's razor |
| "People get lost or confused" | mental model, Jakob's law, paradox of the active user, working memory |
| "Slow, or people give up halfway" | Doherty threshold, goal-gradient effect, Zeigarnik effect, Parkinson's law |
| "Forms keep rejecting input" | Postel's law, Tesler's law, paradox of the active user |
| "Too many settings or options" | choice overload, Hick's law, Pareto principle, Tesler's law |
| "They forget what they were doing" | working memory, Miller's law, chunking, Zeigarnik effect |
| "It ends badly" | peak-end rule, goal-gradient effect, Zeigarnik effect |
