---
name: design-evaluate
description: "Evaluate a UI design in its real context, in the order a person perceives it: what is seen first, then attended to, remembered, judged, and reasoned about. Renders the draft with real content, walks the primary action, checks each stage against UX laws (proximity, Von Restorff, Fitts, Doherty, chunking, peak-end, Hick, Jakob, Tesler, Postel, and more), and returns stage-ordered findings with evidence and the playbook for each fix. Use after any design generation pass, when design mode routes evaluation, or when the user asks whether a design works, why it feels off, or to validate a UI against UX laws."
metadata:
  author: stuffbucket
  version: 1.0.0
---

# Design evaluate

The evaluation half of the design loop, and most of its effort. Generation playbooks make a form; this playbook finds
out what that form does to a person, stage by stage, in the order they meet it.

Concept definitions live in the `design` skill's references. Load them with `get_skill` (name `design`, resource
`references/<file>`): `perception.md`, `attention.md`, `memory.md`, `judgment.md`, `reasoning.md`, and `continuum.md`
for the bands, links, and review paths.

## 1. Frame

- Write the perception line from the `design` skill: the person, their primary action, what they must see first, and
  what they must be able to do. Read `.design-context.md` for the audience.
- Name the context the evaluation must reproduce: the page or flow around the surface, the entry point the person
  arrives from, target viewports and input methods, real content (the longest and shortest values, real data volumes),
  and the states (empty, loading, error, success, partial).
- Weight the stages by the primary action. Finding something known weighs attended and judged (speed, convention,
  option count). Orienting to something unknown weighs seen and remembered (first glance, grouping, disclosure).
  Every stage still gets evidence.

## 2. Make it observable

Evaluate the artifact as a person meets it. In order of preference:

1. Run it and drive it: open it in a browser or the host's preview, capture each target viewport, and perform the
   primary action with pointer, touch emulation, and keyboard.
2. Render a static build, or a screenshot of the component inside its surrounding page.
3. If nothing can render, say so. Evaluate from built HTML with `design-conform` and from the source, and mark each
   stage's confidence as low.

Use real-length content. A layout that works only with placeholder text has not been evaluated.

## 3. Walk the stages in order

For each stage, observe first, then name the concepts that explain what you saw. Record evidence for every stage,
including the ones that pass.

1. **Seen** (`perception.md`). Look at the screenshot for about a second, then blur it, view it in grayscale, and
   shrink it to a quarter size. What is noticed first? Which groups form, and do they match the logical groups? Is
   exactly one element standing out in each region, and is it the right one? Deep dives: `design-taste` for generic
   tells, `design-arrange` for grouping and hierarchy.
2. **Attended** (`attention.md`). Walk the primary action. Trace where the eye and pointer go next; measure the size
   and travel distance of the main targets; time click-to-feedback on a throttled connection; watch every motion.
   Does each action answer within about 0.4 seconds? Does a long task show progress? Deep dives: `design-check`
   (accessibility and performance), `design-optimize`, `design-animate`.
3. **Remembered** (`memory.md`). List what the person must carry from one step to the next; count the items they must
   hold at the hardest step; name the first and last items of each list; mark the peak and the end of the journey.
   Interrupt the task halfway and return. Deep dives: `design-clarify`, `design-onboard`.
4. **Judged** (`judgment.md`). Compare each pattern in the flow with the platform and two or three products the person
   already uses; count the options at each decision point and note whether a default exists; read each label as the
   person would. Before each action, predict the result as they would, then act. Deep dives: `design-critique`
   (heuristic scores and personas), `design-audit` (usability principles).
5. **Reasoned about** (`reasoning.md`). Enter wrong, partial, pasted, and unusual input; trigger the error and empty
   states; trace who does each conversion or decision; for each element, ask what breaks without it. Deep dives:
   `design-harden`, `design-distill`, `design-check`.

Accessibility runs through every stage: contrast and non-color cues when seen, focus order and target size when
attended, recognition over recall when remembered, clear names when judged, and recoverable errors when reasoned about.

## 4. Judge the goals last

After the five stages, judge the goal concepts from the whole: aesthetic-usability effect, flow, cognitive load, and
mental model. A goal is never repaired directly. When one falls short, name the stage findings that cause it; if none
do, go back to the stage the symptom points to with the review paths in `continuum.md`.

## 5. Report

Present findings in stage order, then by severity:

| Stage | Evidence | Finding | Concept (band) | Severity | Fix playbook |
| --- | --- | --- | --- | --- | --- |
| 1 Seen | 1 s glance at 390 px: the eye lands on the promo banner | The primary action does not stand out | Von Restorff effect (relational) | P1 | `design-arrange` |

- **P0** blocks the primary action. **P1** misleads or slows most people. **P2** is noticeable friction. **P3** is
  polish.
- Give every stage a row, even when it passes, with the evidence that shows it passes.
- Add the goal verdicts, the stage confidence (high when observed rendered, low when inferred from source), and the
  generate/evaluate step split for the task so far.

## 6. Loop

Repair P0 and P1 findings in stage order, earliest first: an early-stage fix often changes or removes later findings.
Hand each repair to its generation playbook as a small pass, then re-evaluate the repaired stage and every later one.
Stop when every stage has evidence and no P0 or P1 remains, or report what blocks that. For a review-only request,
stop after the report.
