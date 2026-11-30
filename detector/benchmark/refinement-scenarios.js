// Fresh browser tasks. This module is not imported by either trainer.
const python = 'https://docs.python.org/3/tutorial/index.html';
const mdn = 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide';
const apg = 'https://www.w3.org/WAI/ARIA/apg/patterns/tabs/examples/';
const manual = apg + 'tabs-manual/';
const automatic = apg + 'tabs-automatic/';
const link = (pattern) => ['link', pattern];
const loop = (pattern, times) => ['loop', pattern, times];
const read = (dy) => ['read', dy];
const press = (...keys) => ['keys', keys];
const arrows = (key, n) => press(...Array(n).fill(key));
const focus = ['focus', '[role=tab]'];
const mark = ['mark'];
const pythonIntro = /\/tutorial\/introduction\.html$/;
const pythonFlow = /\/tutorial\/controlflow\.html$/;
const jsGrammar = /\/Guide\/Grammar_and_types$/;
const jsFlow = /\/Guide\/Control_flow_and_error_handling$/;

export const holdoutScenarios = [
  [
    'PYDOC',
    python,
    'quiet',
    'Open the tutorial introduction and return to the index',
    [loop(pythonIntro, 1), read(310)]
  ],
  [
    'PYDOC',
    python,
    'quiet',
    'Deliberately compare the introduction and control-flow pages',
    [loop(pythonIntro, 1), loop(pythonFlow, 1), read(300)]
  ],
  [
    'PYDOC',
    python,
    'help',
    'Keep returning to the same tutorial section while lost',
    [loop(pythonIntro, 1), mark, loop(pythonIntro, 2), read(250)]
  ],
  [
    'PYDOC',
    python,
    'help',
    'Revisit the flow chapter several times without finding a next step',
    [loop(pythonFlow, 1), mark, loop(pythonFlow, 3), read(210)]
  ],
  [
    'PYDOC',
    python,
    'quiet',
    'Intentionally compare the same chapter against the index several times',
    [loop(pythonFlow, 3), read(200)]
  ],
  [
    'MDN',
    mdn,
    'quiet',
    'Read a guide chapter, then return to the guide',
    [loop(jsGrammar, 1), read(350)]
  ],
  [
    'MDN',
    mdn,
    'quiet',
    'Intentionally navigate from the guide to a different topic',
    [link(jsFlow), read(380)]
  ],
  [
    'MDN',
    mdn,
    'help',
    'Keep returning to the same grammar chapter while searching for a detail',
    [loop(jsGrammar, 1), mark, loop(jsGrammar, 2), read(200)]
  ],
  [
    'MDN',
    mdn,
    'help',
    'Search the guide for a detail with little visible interaction',
    [
      ['find', 'asynchronous callback order examples'],
      read(220),
      mark,
      ['find', 'callback order edge case'],
      read(-230),
      ['find', 'asynchronous ordering examples']
    ]
  ],
  [
    'W3C',
    manual,
    'quiet',
    'Choose specific tabs deliberately in a manual activation widget',
    [focus, press('ArrowRight', 'Enter'), press('ArrowRight', 'Enter'), press('ArrowLeft', 'Enter')]
  ],
  [
    'W3C',
    manual,
    'quiet',
    'Reverse the focus direction once before choosing a tab',
    [focus, press('ArrowRight', 'ArrowRight', 'ArrowLeft', 'Enter'), read(210)]
  ],
  [
    'W3C',
    manual,
    'help',
    'Cycle backward through the focus ring without activating anything',
    [focus, arrows('ArrowLeft', 4), mark, arrows('ArrowLeft', 7)]
  ],
  [
    'W3C',
    manual,
    'help',
    'Keep cycling and reversing among tab labels without opening them',
    [
      focus,
      press('ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowRight'),
      mark,
      press(
        'ArrowRight',
        'ArrowRight',
        'ArrowLeft',
        'ArrowLeft',
        'ArrowRight',
        'ArrowRight',
        'ArrowLeft'
      )
    ]
  ],
  [
    'W3C',
    automatic,
    'quiet',
    'Cycle through automatically activated tabs to compare panels',
    [focus, arrows('ArrowRight', 10), read(200)]
  ],
  [
    'W3C',
    automatic,
    'quiet',
    'Choose first and last panels with Home and End',
    [focus, press('End', 'Home', 'End', 'Home'), read(220)]
  ],
  [
    'W3C',
    automatic,
    'help',
    'Look for wording that is absent even though the tabs work',
    [
      focus,
      press('ArrowRight', 'ArrowLeft'),
      ['find', 'synchronization setting'],
      mark,
      press('ArrowRight', 'ArrowLeft'),
      read(190),
      ['find', 'sync setting']
    ]
  ]
].map(([site, url, expected, description, actions], index) => ({
  site,
  url,
  expected,
  description,
  actions,
  id: 'H' + String(index + 1).padStart(2, '0')
}));
