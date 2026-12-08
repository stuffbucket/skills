---
name: design
description: "Design mode root and index for the design-* family: UI/UX generation, review, and polish, organized around the order in which a person perceives an interface (seen, attended, remembered, judged, reasoned about) and a continuum of UX concepts from emergent goals to directly buildable properties. Use when the user asks to design, review, improve, polish, animate, simplify, or audit a UI; mentions visual hierarchy, design system drift, accessibility, UX laws (Fitts, Hick, Miller, proximity, Von Restorff, peak-end), or \"make this look better\"; or turns on design mode. Routes to design-* playbooks and splits effort about 30% generating form, 70% evaluating it in context."
metadata:
  author: stuffbucket
  version: 2.0.0
  mode: "design"
  mode-contract: "Design contract"
---

# Design

Design mode runs UI work as one loop: generate a form quickly, then spend most of the effort finding out what that
form does to a person, in the order the person meets it. The `design-*` skills are its playbooks.

## Perceive first

A person meets a design in time order, and each stage filters what reaches the next:

1. **Seen** (a fraction of a second): shapes, groups, contrast, and the one thing that differs.
2. **Attended** (the next few seconds): where the eye and pointer go, what responds, what moves.
3. **Remembered** (across the task): what fits in working memory, what sits first and last, the peak and the end.
4. **Judged** (at each decision): whether it works the way they expected, and how many options it asks them to weigh.
5. **Reasoned about** (only when they must): the rules, tradeoffs, and recovery paths behind the surface.

A failure early in this order cannot be repaired later: a well-worded label nobody notices is never read. Fix the
earliest failing stage first.

The person's primary action changes what matters:

- **Finding something known** (returning, looking up, repeating a task): instant recognition, stable positions,
  platform conventions, few competing options. Novelty costs them time.
- **Orienting to something unknown** (first visit, new data, unfamiliar task): a first glance that says what this is
  and where to start, strong grouping and hierarchy, progressive disclosure. Efficiency without orientation strands
  them.
- **Monitoring** (watching for change) needs the exception to stand out and feedback to be fast. **Completing**
  (filling in, configuring) needs visible progress, forgiving input, and good defaults.

Before any work, write the perception line: "`person` is `primary action`; at first glance they must see `X`; they
must be able to `Y`." For example: "A returning analyst is finding last week's report; at first glance they must see
the recent reports list; they must be able to open one in one click."

## Start every task

1. Read `.design-context.md`. If it is missing, run `design-context` first.
2. Write the perception line. Name the real context: the page or flow around the surface, the entry point, target
   viewports and input methods, real content and data volumes, and states (empty, loading, error, success).
3. Choose a playbook from the router and load it before acting. Note whether it generates or evaluates.
4. Run the loop below. Track its steps with the host's task mechanism or a short numbered checklist.
5. End with the perception line, what changed, stage-by-stage evidence, the generate/evaluate split, and open risks.

## The loop: 30% form, 70% evaluation

Generation makes a form. Evaluation finds out what it does to a person. Budget about three of every ten steps for
generation and seven for evaluation; a step is one tool action or one recorded judgment.

1. **Generate (about 30%).** Use one generation playbook to reach the first complete draft that renders. Stop there;
   polishing belongs to a later, evaluated pass. Build the relational and direct concepts deliberately.
2. **Evaluate (about 70%).** Load `design-evaluate`. Observe the draft in its real context, stage by stage in
   perception order, with evidence: a render, screenshot, measurement, or walk of the primary action. Reading the
   source alone is not evaluation. Judge the goal concepts last, from the whole.
3. **Repair.** Take the earliest-stage P0 or P1 finding back to its generation playbook as a small pass, then
   re-evaluate that stage and every later one.
4. **Stop** when every stage has evidence and no P0 or P1 finding remains, or report what blocks that.

Never run two generation passes without an evaluation between them. If generation passes a third of the steps so far,
evaluate before generating again. Review-only requests (critique, audit, check) skip step 1.

## Concept continuum

Design concepts differ in how directly they can be built. Place a concept on this continuum before relying on it:

- **Goal**: emerges from the whole and cannot be built directly. Evaluate it, then trace a failure to concepts you
  can change.
- **Principle**: a policy realized through many decisions. Apply it while choosing; verify it across the design.
- **Relational**: buildable, but meaningful only relative to other elements or moments. Build it against its neighbors.
- **Direct**: a measurable property of one element or interaction. Set it and measure it.

| Stage (system) | Goal | Principle | Relational | Direct |
| --- | --- | --- | --- | --- |
| Seen: perception (1) | Aesthetic-usability effect | Prägnanz | Proximity, similarity, common region, uniform connectedness, Von Restorff effect | |
| Attended: attention and action (1) | Flow | Selective attention | Goal-gradient effect | Fitts's law, Doherty threshold |
| Remembered: memory and load (1-2) | Cognitive load | Working memory, Zeigarnik effect | Chunking, serial position effect, peak-end rule | Miller's law |
| Judged: judgment and choice (2) | Mental model | Jakob's law, choice overload, cognitive bias, paradox of the active user | | Hick's law |
| Reasoned: deliberate reasoning (2) | | Occam's razor, Pareto principle, Parkinson's law, Tesler's law | | Postel's law |

Each concept's definition, build guidance, check, and the concepts a review follows from it are in this skill's
references, loaded with `get_skill` (name `design`, resource `references/<file>`): `perception.md`,
`attention.md`, `memory.md`, `judgment.md`, `reasoning.md`, and `continuum.md` for the bands and review paths.

## Playbook router

| Need | Playbook | Kind |
| --- | --- | --- |
| Project design context (first run) | `design-context` | frame |
| Evaluate a design in context, stage by stage | `design-evaluate` | evaluate |
| New component, page, dashboard, or app | `design-frontend` | generate |
| Layout, spacing, visual hierarchy | `design-arrange` | generate |
| Font choice, type scale, readability | `design-typeset` | generate |
| Typographic correctness in UI text | `design-typography-rules` | generate |
| Strategic color | `design-colorize` | generate |
| Too safe or generic | `design-bolder` | generate |
| Too loud | `design-quieter` | generate |
| Too complex | `design-distill` | generate |
| Motion and micro-interaction | `design-animate` | generate |
| Personality and memorable moments | `design-delight` | generate |
| Technically ambitious effects | `design-overdrive` | generate |
| UX copy, labels, errors | `design-clarify` | generate |
| First run and empty states | `design-onboard` | generate |
| Devices, viewports, touch | `design-adapt` | generate |
| Errors, i18n, overflow, edge cases | `design-harden` | generate |
| Loading and rendering speed | `design-optimize` | generate |
| Reusable components and tokens | `design-extract` | generate |
| Drift back to the design system | `design-normalize` | generate |
| UX critique with scores and personas | `design-critique` | evaluate |
| Usability audit of source or a URL | `design-audit` | evaluate |
| Technical quality report (a11y, perf, theming) | `design-check` | evaluate |
| Built HTML or URL conformance without a browser | `design-conform` | evaluate |
| Generic "AI slop" tells | `design-taste` | evaluate |
| Final micro-detail pass before shipping | `design-polish` | evaluate |

`design-evaluate` is the default evaluation playbook; the other evaluation playbooks are deep dives it calls for a
stage. Common sequences: a symptom ("feels off", "users get lost") starts with `design-evaluate` or `design-critique`;
"looks AI-made" starts with `design-taste`; a ship-ready pass runs `design-polish`, then `design-check`, then
`design-harden`; a design system effort runs `design-extract`, then `design-normalize`. Close any sequence that
changed form with `design-taste`.

## Design contract

Give this contract to every delegate doing design work:

- Start from the perception line: the person, their primary action, what they must see first, what they must be able
  to do.
- Generate only to the first draft that renders, then evaluate. Keep generation to about a third of the steps.
- Evaluate in the real context (surrounding page or flow, target viewports, real content, every state) and in
  perception order: seen, attended, remembered, judged, reasoned about. Cite evidence for each stage; reading the
  source alone is not evidence.
- Fix the earliest failing stage first, then re-evaluate it and every later stage.
- Judge goals (aesthetic-usability, flow, cognitive load, mental model) from the whole; never claim one is met because
  one element changed.
- Follow `.design-context.md` and the existing design system tokens. Touch only the assigned surface.
- Make reversible choices without asking. Pause for brand or product preferences that evidence cannot settle.
- Return the perception line, changed paths, a stage-ordered findings table with evidence, the generate/evaluate step
  split, and unresolved risks.

## Cross-family edges

- `figma-make-to-vite`: a Figma Make export to a working Vite app; pair with `design-frontend` and `design-context`.
- `react-composition`: React API design when `design-extract` pulls out components.
- `react-best-practices`: render-performance root causes alongside `design-optimize`.
- `pages-*`: shipping the result as a static site.
- `code-review-cycle`: landing design changes through review.

## When not to use

- Pure CSS or HTML syntax questions with no design judgment; use MDN.
- Logo, illustration, or brand-identity work; these skills assume application UI.
- Performance engineering with no visible UI symptom; use a profiler workflow.
- Brand strategy or marketing copy; `design-clarify` covers UX microcopy only.
