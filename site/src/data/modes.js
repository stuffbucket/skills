// Site copy for session modes.
//
// Which modes exist comes from the plugin itself: build-index.js lists every catalog skill that
// declares `metadata.mode` in plugins/stuffbucket/router/index.json (`modes`), and the About page
// renders exactly that list. This file only supplies the human-facing title and summary for each
// mode id, in the order the page lists them. To describe a new mode, add one entry here; a mode
// without an entry still renders (after these), using its mode skill's description.

export const MODES = [
  {
    id: 'rigor',
    title: 'Rigor',
    summary:
      'Evidence-driven engineering. Routes investigations, bug fixes, features, refactors, performance work, evals, ' +
      'pull requests, and long-running runs through playbooks that demand a stated contract and verification evidence.',
  },
  {
    id: 'noodle',
    title: 'Noodle',
    summary:
      'A staged skill pipeline. Coordinates work through stages such as schedule, plan, execute, quality, review, ' +
      'debugging, testing, reflection, and worktree isolation.',
  },
  {
    id: 'design',
    title: 'Design',
    summary:
      'UI work in the order a person perceives it: seen, attended, remembered, judged, reasoned about. Spends about ' +
      '30% of the effort generating form and 70% evaluating it in context, stage by stage, with rendered evidence.',
  },
];
