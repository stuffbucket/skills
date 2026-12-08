# Attention and action: what is attended to

Stage 2, System 1. After the first glance, attention narrows to a path: where the eye goes next, where the pointer or
finger travels, and whether the interface answers. Evaluate it by performing the primary action with pointer, touch,
and keyboard, and by timing the responses.

## Selective attention

**Principle.** People attend to what serves their current goal and filter out the rest, including things that look
like ads, banners, or decoration. Anything outside the goal's path is easily missed, however large it is.

- Build: put information where the task already takes the eye, next to the control it concerns. Give alerts and
  status a form that does not resemble promotion.
- Check: walk the primary action and list what the eye passes over. Is every message the person needs on that path?
  Has a crucial notice been styled like a banner?
- Follow: Von Restorff effect (`perception.md`) for making the right thing differ; Fitts's law for the path the hand
  takes; cognitive load (`memory.md`) when too much competes.

## Fitts's law

**Direct.** The time to reach a target grows with its distance and shrinks with its size. Small, distant targets are
slow and error-prone, especially on touch.

- Build: make primary targets large (at least 44 by 44 CSS pixels on touch) and close to where the previous action
  ended; use the whole row or card as the hit area; keep destructive actions away from frequent ones.
- Check: measure the primary targets' rendered size and the travel between consecutive actions in the main task.
  Try the task one-handed on a phone viewport.
- Follow: Hick's law (`judgment.md`) for the decision before the movement; Doherty threshold for the answer after it;
  goal-gradient effect when the path is long.

## Doherty threshold

**Direct.** When the system answers within about 400 milliseconds, people stay engaged and keep a steady rhythm;
slower answers break attention and invite them to wander.

- Build: acknowledge every action immediately (pressed state, optimistic update, skeleton) even when the work takes
  longer; show progress for anything past about a second.
- Check: time click-to-feedback for each step of the primary action on a throttled connection and a mid-range device.
  Any step without visible feedback inside the threshold is a finding.
- Follow: flow for the cumulative effect; design-optimize for the cause; goal-gradient effect for long waits.

## Flow

**Goal.** Full, effortless absorption in a task, when its challenge fits the person's skill and the interface never
interrupts. It emerges from many small things going right and is broken by any one of them going wrong.

- Build: nothing directly. Remove interruptions, keep feedback fast, match difficulty to the audience, and keep the
  next step visible.
- Check: last, after the stage pass. Walk the whole task without stopping; mark every place you hesitated, waited, or
  looked for the next step. Each mark traces to another concept.
- Follow: Doherty threshold for waits; choice overload and Hick's law (`judgment.md`) for hesitations; cognitive load
  (`memory.md`) for effort; mental model (`judgment.md`) for surprises.

## Goal-gradient effect

**Relational.** People speed up as they near the end of a task, and perceived progress motivates them more than the
distance itself. Progress exists only relative to the whole task.

- Build: show progress as steps done out of steps total; give credit for work already done; shorten the visible path
  by grouping steps.
- Check: at each step of a multistep flow, can the person tell how far they are and how far remains? Does the count
  ever go backwards or jump?
- Follow: Zeigarnik effect (`memory.md`) for unfinished tasks; peak-end rule (`memory.md`) for the finish;
  uniform connectedness (`perception.md`) for how steps are drawn.
