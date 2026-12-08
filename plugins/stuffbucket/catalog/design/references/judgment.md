# Judgment and choice: what is judged

Stage 4, System 2. At each decision point the person compares the design with what they expected and weighs the
options it offers. Evaluate it by comparing the design with the platform and with the other tools the person uses,
by counting the options at each decision, and by reading every label in the person's own vocabulary.

## Mental model

**Goal.** The person's working belief about how the system behaves, built from every product they have used. When the
design matches it, people predict outcomes correctly; when it does not, they make confident mistakes. The match
emerges from the whole product and cannot be built in one place.

- Build: nothing directly. Learn the person's model (their words, their other tools, their workflow), then let
  conventions, labels, and behavior follow it. Where the model is wrong, show the real behavior at the moment it
  matters.
- Check: last, after the stage pass. Before each action in the primary task, predict what will happen as the person
  would, then act. Every mismatch is a finding; a mismatch with irreversible effect is severe.
- Follow: Jakob's law for conventions; paradox of the active user for how people learn; cognitive bias for systematic
  misreadings; choice overload when an unfamiliar model turns every step into a decision; Tesler's law
  (`reasoning.md`) for complexity that leaks.

## Jakob's law

**Principle.** People spend most of their time in other products, so they expect yours to work like those. Matching
established patterns lets them reuse what they know; breaking them costs time and trust.

- Build: use the platform's and the category's standard placement, wording, icons, and interactions. Depart from
  convention only where the gain is clear and the new pattern is learnable on sight.
- Check: list the patterns in the primary flow (navigation, search, forms, cart, settings) and compare each with two or
  three products the person already uses. Every unexplained departure is a finding.
- Follow: mental model for the deeper match; similarity (`perception.md`) for internal consistency; choice overload
  when a novel pattern adds decisions.

## Hick's law

**Direct.** Decision time grows with the number and complexity of the options presented. It is a measurable property
of one decision point: count the options and how hard they are to tell apart.

- Build: show fewer options at once; mark a recommended or default choice; split complex decisions into steps; move
  rare options behind a disclosure.
- Check: count the options at each decision point in the primary action. Flag points with more than about four
  comparable options and no default.
- Follow: choice overload for the emotional cost; Fitts's law (`attention.md`) for the movement after the decision;
  Pareto principle (`reasoning.md`) for which options to keep visible.

## Choice overload

**Principle.** Too many options make people decide worse, more slowly, or not at all, and leave them less satisfied
with what they chose. It is a review hub: many problems surface here, and the remedies are found in other concepts.

- Build: curate (fewer, distinct options); sort and filter; recommend; compare side by side; let people defer a choice.
- Check: at each decision point, can the person name the differences between options without opening each one? Does
  anyone abandon or default at random?
- Follow: Hick's law for the count; Fitts's law (`attention.md`) for reaching the choice; Doherty threshold
  (`attention.md`) for comparing quickly; Miller's law (`memory.md`) for what must be held while comparing.
  It is reached from aesthetic-usability, Prägnanz, flow, Miller's law, Jakob's law, mental model, Postel's law, and
  Tesler's law.

## Cognitive bias

**Principle.** Systematic shortcuts in judgment, such as anchoring on the first number, preferring the default, or
weighing losses above gains, shape what people choose regardless of the options' merits. Designs use them whether or
not they intend to.

- Build: set defaults that serve the person; frame choices neutrally; order and anchor honestly. Never use bias to push
  a choice against the person's interest.
- Check: for each decision, ask which option the layout, order, default, and framing favor. Is that the option the
  person would choose with full information?
- Follow: mental model for misreadings; serial position effect (`memory.md`) for order effects; Von Restorff effect
  (`perception.md`) for emphasis.

## Paradox of the active user

**Principle.** People start using a product right away rather than reading instructions, even when learning first
would save them time. They learn by doing and by stumbling.

- Build: teach in context, at the moment of need (inline hints, empty states that act as instructions, progressive
  disclosure); make exploration safe with undo.
- Check: perform the primary action with no prior instruction. Is every needed explanation available at the point of
  use? Does any step rely on a tutorial the person skipped?
- Follow: mental model for what they assume; Zeigarnik effect (`memory.md`) for setup checklists; Postel's law
  (`reasoning.md`) for forgiving their guesses.
