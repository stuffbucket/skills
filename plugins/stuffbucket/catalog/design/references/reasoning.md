# Deliberate reasoning: what is reasoned about

Stage 5, System 2. The slowest stage: the person thinks about rules, tradeoffs, errors, and recovery only when the
earlier stages did not carry them. These concepts also guide the designer's own reasoning about what to keep, where
complexity lives, and how strict to be. Evaluate them by trying wrong, partial, and unusual input, by tracing where the
system's complexity ends up, and by asking what could be removed.

## Occam's razor

**Principle.** Among designs that meet the need equally well, choose the one with the fewest assumptions and parts.
Every element must earn its place.

- Build: remove elements, options, and states until removing one more would hurt the primary action; prefer one
  clear path over several partial ones.
- Check: for each element on the screen, ask what breaks if it goes. Elements whose removal breaks nothing are
  findings.
- Follow: Prägnanz (`perception.md`) for the visual result; Tesler's law before removing something the person still
  needs; Pareto principle for choosing what stays.

## Pareto principle

**Principle.** A small share of features, content, or paths usually accounts for most of the use and most of the
value. Effort and prominence should follow that share.

- Build: identify the few tasks most people do most often and make them the most prominent and polished; demote the
  rest without removing it.
- Check: compare prominence with use. Is the most-used action the most reachable? Does a rare action take prime
  space?
- Follow: Hick's law (`judgment.md`) for options to hide; serial position effect (`memory.md`) for where the vital few
  sit; Occam's razor for what to drop.

## Parkinson's law

**Principle.** A task grows to fill the time allowed for it. People given an open-ended form or an unbounded flow take
longer and hesitate more than when the design makes the task short and the end visible.

- Build: prefill what is known (autofill, saved details, smart defaults); show the expected duration; shorten flows to
  their essential steps.
- Check: time the primary action against its essential work. Every step or field that the system could have filled
  is a finding.
- Follow: goal-gradient effect (`attention.md`) for a visible end; Doherty threshold (`attention.md`) for pace;
  Postel's law for accepting what people enter quickly.

## Postel's law

**Direct.** Be liberal in what you accept from people and precise in what you give back. Input that a person
reasonably means should work, whatever its format.

- Build: accept common variants (spaces and dashes in phone and card numbers, any date order the locale implies, pasted
  text with stray whitespace); normalize silently; keep output consistent.
- Check: enter each field's value in three plausible formats, then paste it. Any rejected input that has one obvious
  meaning is a finding; so is any error that does not say how to fix it.
- Follow: Tesler's law for who absorbs the format work; paradox of the active user (`judgment.md`) for guesses;
  choice overload (`judgment.md`) when strictness turns into extra decisions.

## Tesler's law

**Principle.** Every task has complexity that cannot be removed, only moved. If the system does not absorb it, the
person must. Good design moves it into the system.

- Build: decide explicitly who handles each piece of inherent complexity; let the system compute, infer, and default
  wherever it can; keep expert controls available without forcing them on everyone.
- Check: list the decisions and conversions the person makes in the primary action. Which could the system make? Did
  a simplification just push work onto the person somewhere else?
- Follow: Occam's razor for complexity that is not inherent; mental model (`judgment.md`) for complexity that leaks
  through; choice overload (`judgment.md`) for complexity surfaced as options.
