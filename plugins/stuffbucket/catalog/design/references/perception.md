# Perception: what is seen first

Stage 1, System 1. Everything here happens in the first glance, before the person reads a word. Evaluate it from a
render: a one-second look, a blurred or squinted view, a grayscale copy, and a thumbnail at about a quarter size.

Each entry gives the concept's band on the continuum (goal, principle, relational, direct), what it means, how to
build it, how to check it, and the concepts a review should follow from it.

## Aesthetic-usability effect

**Goal.** People judge an interface that looks well made as easier to use, and forgive more of its friction. The
effect comes from the whole design; no single element produces it, and it can hide real usability problems in tests.

- Build: nothing directly. It follows from coherent grouping, one clear focal point, consistent rhythm, and type and
  color that fit the context.
- Check: last, after the stage pass. Ask whether the first impression matches the quality of the experience. When
  testers praise the look but fail tasks, the effect is masking problems; weigh their task results over their words.
- Follow: Prägnanz and proximity when it looks cluttered; Von Restorff effect when nothing leads; choice overload
  (`judgment.md`) and flow (`attention.md`) when it looks good but stalls people.

## Law of Prägnanz

**Principle.** People read an ambiguous or complex figure as the simplest shape that explains it. A layout with a few
strong, simple shapes is understood faster than one with many irregular edges.

- Build: align to a small number of edges; prefer simple containers and silhouettes; remove borders, dividers, and
  decorations that create shapes without meaning.
- Check: blur the screenshot until text is unreadable. Count the large shapes. Does the outline still show the
  structure the person needs?
- Follow: proximity and common region for how the shapes form; Occam's razor (`reasoning.md`) when simplifying the
  structure itself; choice overload (`judgment.md`) when every shape is a separate decision.

## Law of proximity

**Relational.** Things placed near each other are read as belonging together. Distance is the cheapest grouping
signal and overrides most others.

- Build: make spacing inside a group clearly smaller than spacing between groups; put a label nearer its control than
  its neighbor's; use a spacing scale with distinct steps.
- Check: in the blurred view, do the visual clusters match the logical groups? Look for labels that sit equidistant
  between two fields and for uniform padding that merges unrelated items.
- Follow: common region when spacing alone cannot separate groups; chunking (`memory.md`) for how many groups form;
  similarity for grouping conflicts.

## Law of similarity

**Relational.** Elements that share color, shape, size, or treatment are read as the same kind of thing, wherever
they sit. Inconsistent styling for one kind of thing, or matching styling for different kinds, breaks that reading.

- Build: give each kind of element one treatment (all links alike, all destructive actions alike); keep a different
  treatment for things that behave differently.
- Check: list the visual treatments on the screen and map each to a meaning. Two treatments for one meaning, or one
  treatment for two meanings, is a finding.
- Follow: Von Restorff effect for the deliberate exception; Jakob's law (`judgment.md`) for whether the treatments
  match conventions; proximity when similarity and spacing disagree.

## Law of common region

**Relational.** Elements inside a shared boundary, such as a card, panel, or tinted band, are read as a group, even
when they are far apart or look different.

- Build: use a container when proximity is not enough, such as dense layouts or groups with mixed content. Do not
  nest containers when spacing would do.
- Check: count container levels; more than two nested boundaries usually means the grouping is unclear. Check that
  each region holds exactly one logical group.
- Follow: Prägnanz when containers multiply; proximity for the cheaper alternative; chunking (`memory.md`) for the
  number of regions.

## Law of uniform connectedness

**Relational.** Elements joined by a line, a connector, or a continuous color field are read as more related than
elements that are merely near or alike.

- Build: connect the steps of a sequence, a label to its data point, or a tab to its panel. Reserve connectors for real
  relationships.
- Check: does every line or connector express a relationship the person needs? Does a decorative line imply a
  relationship that does not exist?
- Follow: goal-gradient effect (`attention.md`) for connected progress steps; serial position effect (`memory.md`)
  for sequences.

## Von Restorff effect

**Relational.** Among similar items, the one that differs is noticed and remembered. It exists only against a field
of sameness, so a second standout competes with the first and a screen of standouts has none.

- Build: make the single most important item differ in one or two channels (color, size, weight, shape, motion) and
  keep its neighbors quiet. Do not rely on color alone.
- Check: in a one-second glance, is the intended item the first thing a viewer names? Count the elements that stand
  out in each region; more than one is a finding.
- Follow: selective attention (`attention.md`) when the standout is ignored because it looks like an ad; similarity
  when the field is not uniform enough to contrast with; serial position effect (`memory.md`) for where the standout
  sits.
