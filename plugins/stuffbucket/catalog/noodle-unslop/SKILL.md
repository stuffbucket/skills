---
name: noodle-unslop
description: "Use when editing documentation, pull-request text, reports, or other prose to remove formulaic AI writing while preserving meaning, evidence, and the author's intended voice."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/unslop"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Unslop prose

Preserve meaning and factual confidence. Improve voice without inventing personality or facts.

## Process

1. Identify audience, purpose, and intended tone.
2. Scan for every applicable content, language, style, communication, and filler pattern in the complete catalog below.
3. Replace abstract AI vocabulary with precise domain words.
4. Break forced groups of three, false ranges, synonym cycling, and repetitive sentence shapes.
5. Remove punctuation, formatting, and chatbot artifacts identified by the catalog.
6. Vary rhythm naturally. Use first person only when it matches the author.
7. Keep specific evidence, caveats, and useful repetition.
8. Read the result aloud mentally and ask what still makes it sound generated.

Do not make technical prose less exact merely to sound casual. Do not erase a deliberate house style.

## Complete pattern catalog

Fix a pattern only when it conflicts with the intended voice.

### Content

- **1. Significance inflation:** Cut claims such as "pivotal moment", "testament to", "evolving landscape", "setting
  the stage for", "indelible mark", or "deeply rooted". State what happened.
- **2. Notability name-dropping:** Do not list publications without context. Name the relevant source and what it said.
- **3. Superficial -ing clauses:** Delete or substantiate clauses such as "highlighting", "ensuring", "reflecting",
  "showcasing", or "fostering".
- **4. Promotional language:** Replace words such as "nestled", "vibrant", "breathtaking", "groundbreaking",
  "renowned", "stunning", and "must-visit" with neutral facts.
- **5. Vague attribution:** Replace "experts believe", "reports suggest", or "critics argue" with a named source or
  remove the claim.
- **6. Formulaic challenge framing:** Replace "Despite challenges, X continues to thrive" with the specific facts.

### Language

- **7. Abstract AI vocabulary:** Replace "additionally", "crucial", "delve", "enduring", "enhance", "fostering",
  "garner", "interplay", "intricate", abstract "landscape", "pivotal", "showcase", abstract "tapestry",
  "testament", "underscore", and "vibrant" with precise domain words.
- **8. Copula avoidance:** Prefer "is" or "has" over "serves as", "stands as", "boasts", or ornamental "features".
- **9. Negative parallelism:** Replace "not just X, but Y" with the direct claim.
- **10. Forced groups of three:** Use the natural number of points.
- **11. Synonym cycling:** Pick one term for the same subject and repeat it when clarity benefits.
- **12. False ranges:** Do not write "from X to Y" unless X and Y lie on a meaningful scale.

### Style

- **13. Em-dash overuse:** Prefer periods, commas, or parentheses unless an em dash serves the established style.
- **14. Colon overuse:** Keep colons for lists or examples, not as habitual mid-sentence connectors.
- **15. Decorative bolding:** Do not bold every proper noun, acronym, or list lead-in.
- **16. Inline-header lists:** Turn patterns such as "**Performance:** Performance improved" into prose or a real
  table.
- **17. Title-case headings:** Use sentence case unless the house style requires otherwise.
- **18. Decorative emoji:** Remove emoji used only to decorate headings or bullets.
- **19. Curly quotes:** Use straight quotes when the target's technical or house style requires them.

### Communication artifacts

- **20. Chatbot phrases:** Remove "I hope this helps", "Let me know if", "Of course", and "Certainly" when they add
  nothing.
- **21. Cutoff disclaimers:** Replace "While specific details are limited" with evidence or remove it.
- **22. Sycophantic openings:** Replace "Great question" or "You're absolutely right" with a direct response.

### Filler

- **23. Filler phrases:** Change "in order to" to "to", "due to the fact that" to "because", and delete "it is
  important to note that" when it adds no meaning.
- **24. Stacked hedging:** Reduce phrases such as "could potentially possibly be argued that it might" to the warranted
  qualifier, such as "may".
- **25. Generic conclusions:** Replace "the future looks bright" with a specific plan, fact, or no conclusion.

When package files are available, `references/patterns.md` provides the same catalog as a separately loadable reference;
it is not required to perform this workflow.
