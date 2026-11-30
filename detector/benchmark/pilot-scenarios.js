// Each site has two routine tasks and two scripted "would accept help" episodes.
const ircc =
  'https://www.canada.ca/en/immigration-refugees-citizenship/services/study-canada/study-permit';
const github = 'https://docs.github.com/en/pull-requests';
const tabs = 'https://www.w3.org/WAI/ARIA/apg/patterns/tabs/examples/tabs-manual/';
const dialog = 'https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/dialog/';
const wiki = 'https://en.wikipedia.org/wiki';
const uk = 'https://www.gov.uk/check-uk-visa';
const nlb = 'https://www.nlb.gov.sg/main/visit-us/our-libraries-and-locations';
const mcf = 'https://careershorizon.mycareersfuture.gov.sg/career-tools';
const usa = 'https://www.usajobs.gov/?contentID=948';

function group(site, start, tasks) {
  return tasks.map(([description, actions, url = start], index) => ({
    site,
    description,
    actions,
    url,
    expected: index < 2 ? 'quiet' : 'help'
  }));
}

const find = (text) => ['find', text];
const link = (pattern) => ['link', pattern];
const visible = (pattern) => ['visible', pattern];
const focus = (selector) => ['focus', selector];
const keys = (...input) => ['keys', input];
const read = (distance) => ['read', distance];
const loop = (pattern, rounds) => ['loop', pattern, rounds];
const click = (role, pattern) => ['click', role, pattern];
const type = (value) => ['type', value];
const mark = ['mark'];

export const scenarios = [
  ...group('IKEA', 'https://www.ikea.com/sg/en/cat/desks-for-home-20651/', [
    [
      'Find a specific desk and read its dimensions',
      [visible(/Home desk for study/), find('MICKE'), read(320), visible(/105x50/)]
    ],
    [
      'Find two desk ranges and compare the listings deliberately',
      [find('MICKE'), read(350), find('LAGKAPTEN'), visible(/LAGKAPTEN/)]
    ],
    [
      'Try different product words while unable to locate an assembly instruction',
      [
        find('assembly instructions'),
        read(520),
        find('manual for MICKE'),
        mark,
        find('instructions MICKE'),
        read(-420),
        find('assembly booklet')
      ]
    ],
    [
      'Repeatedly revise the product search while trying to express a size constraint',
      [
        focus('#ikea-search-input'),
        type('micke 105'),
        keys('Control+a'),
        type('desk depth'),
        mark,
        keys('Control+a'),
        type('small desk 50cm'),
        keys('Control+a'),
        type('narrow table')
      ]
    ]
  ]),
  ...group('WIKI', wiki + '/Singapore', [
    [
      'Locate Singapore’s transport section on the article',
      [find('Transport'), read(275), visible(/Singapore/)]
    ],
    [
      'Follow a related article and deliberately return',
      [link(/\/wiki\/Southeast_Asia$/), ['assert', 'h1:visible'], ['back'], visible(/Singapore/)]
    ],
    [
      'Search within a page, repeatedly revising a failed term',
      [
        find('municipal railway timetable'),
        read(380),
        find('urban rail timetable'),
        mark,
        find('rail timetable Singapore'),
        read(-490),
        find('train timetables')
      ]
    ],
    [
      'Return repeatedly to a related page while trying to find an exact detail',
      [loop(/\/wiki\/Southeast_Asia$/, 1), mark, loop(/\/wiki\/Southeast_Asia$/, 2), read(420)]
    ]
  ]),
  ...group('MCF', mcf, [
    [
      'Locate the public CareersFinder tool',
      [visible(/Career Tools/), find('CareersFinder'), read(330), visible(/CareersFinder/)]
    ],
    [
      'Locate the resume builder and its sign-in boundary',
      [find('Resume Builder'), visible(/Resume Builder/), find('Sign In to Try Now'), read(410)]
    ],
    [
      'Search the careers page repeatedly for job listings',
      [
        find('software internship listings'),
        read(400),
        find('software jobs'),
        mark,
        find('job openings list'),
        read(-490),
        find('browse jobs')
      ]
    ],
    [
      'Keep scanning for the previous quiz result instead of starting a new one',
      [
        read(650),
        find('previous recommendations'),
        mark,
        read(-500),
        find('past quiz answers'),
        keys('Tab', 'Tab', 'Shift+Tab', 'Tab'),
        find('quiz history')
      ]
    ]
  ]),
  ...group('IRCC', ircc + '.html', [
    [
      'Find the study-permit documents list',
      [link(/get-documents\.html$/), visible(/Get the right documents/), read(430)]
    ],
    [
      'Find the public application instructions',
      [link(/\/apply\.html$/), visible(/How to apply/), read(520)]
    ],
    [
      'Loop through the overview and documents list while seeking an exchange-specific answer',
      [
        loop(/get-documents\.html$/, 1),
        mark,
        loop(/get-documents\.html$/, 2),
        find('exchange semester checklist')
      ]
    ],
    [
      'Get stuck distinguishing eligibility from the application process',
      [
        link(/eligibility\.html$/),
        read(430),
        ['back'],
        mark,
        loop(/\/apply\.html$/, 1),
        loop(/eligibility\.html$/, 1),
        find('student exemption')
      ]
    ]
  ]),
  ...group('ICA', 'https://www.ica.gov.sg/information-and-e-services', [
    [
      'Find the SG Arrival Card service entry',
      [find('SG Arrival Card'), visible(/SG Arrival Card/), read(390)]
    ],
    [
      'Find the visit pass extension instructions in the public service index',
      [find('Short-Term Visit Pass Extension'), visible(/Short-Term Visit Pass Extension/), read(360)]
    ],
    [
      'Scan different areas of the index while looking for an arrival-card exception',
      [
        find('SG Arrival Card'),
        read(530),
        find('arrival card exemption'),
        mark,
        read(-600),
        find('transit exception'),
        find('arrival form exemption')
      ]
    ],
    [
      'Switch between searching and keyboard scanning for the right visit-pass service',
      [
        find('Short-Term Visit Pass'),
        read(480),
        mark,
        find('visa-free extension'),
        keys('Tab', 'Tab', 'Tab', 'Shift+Tab', 'Tab'),
        find('extend arrival card')
      ]
    ]
  ]),
  ...group('NLB', nlb, [
    [
      'Find the National Library entry on the public locations index',
      [find('National Library'), visible(/National Library/), read(370)]
    ],
    [
      'Find opening hours on the National Library building’s page',
      [find('Opening Hours'), visible(/Opening Hours/i), read(440)],
      nlb + '/libraries/national-library-singapore'
    ],
    [
      'Look for a book from the locations index and get no matching detail',
      [
        find('The Hobbit copy available'),
        read(550),
        find('The Hobbit Bedok'),
        mark,
        find('Hobbit available copy'),
        read(-490),
        find('Hobbit call number')
      ]
    ],
    [
      'Scan the wrong location directory trying to find e-book access',
      [
        read(640),
        find('e-book download help'),
        mark,
        read(-570),
        find('OverDrive hold queue'),
        keys('Tab', 'Tab', 'Shift+Tab', 'Tab'),
        find('digital hold options')
      ]
    ]
  ]),
  ...group('GITHUB', github, [
    [
      'Find the create-pull-request article',
      [link(/\/creating-a-pull-request$/), visible(/Creating a pull request/), read(470)]
    ],
    [
      'Find the change-base-branch article from the docs index',
      [
        link(/\/changing-the-base-branch-of-a-pull-request$/),
        visible(/Changing the base branch/),
        read(350)
      ]
    ],
    [
      'Revisit the two merge-conflict approaches without settling on one',
      [
        loop(/\/resolving-a-merge-conflict-on-github$/, 1),
        mark,
        loop(/\/resolving-a-merge-conflict-using-the-command-line$/, 1),
        loop(/\/resolving-a-merge-conflict-on-github$/, 1)
      ]
    ],
    [
      'Search the current pull request docs repeatedly for an exact syncing instruction',
      [
        find('Keeping your pull request in sync'),
        read(340),
        find('sync base fork ahead'),
        mark,
        find('update branch behind base'),
        read(-430),
        find('behind base missing button')
      ]
    ]
  ]),
  ...group('W3C', tabs, [
    [
      'Switch to the next tab and activate it on purpose',
      [
        focus('[role=tab]'),
        keys('ArrowRight', 'Enter'),
        ['assert', '[role=tab][aria-controls="tabpanel-2"][aria-selected=true]']
      ]
    ],
    [
      'Walk backward through tab stops deliberately',
      [
        focus('[role=tab]'),
        keys('Tab', 'Shift+Tab', 'ArrowLeft', 'Enter', 'Tab'),
        visible(/Example of Tabs/)
      ]
    ],
    [
      'Keep moving keyboard focus without activating the desired tab',
      [
        focus('[role=tab]'),
        keys('ArrowRight', 'ArrowRight'),
        mark,
        keys('ArrowLeft', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowRight'),
        ['assert', '[role=tab][aria-controls="tabpanel-1"][aria-selected=true]']
      ]
    ],
    [
      'Cycle inside a dialog when trying to reach a control outside it',
      [
        click('button', /^Add Delivery Address$/),
        keys('Tab', 'Tab', 'Tab'),
        mark,
        keys('Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab'),
        ['assert', '[role=dialog]:visible'],
        ['recover', 'Escape']
      ],
      dialog
    ]
  ]),
  ...group('USAJOBS', usa, [
    [
      'Find the federal search box and prepare a software keyword',
      [focus('#k'), type('software engineer'), ['selected', '#k', 'software engineer'], read(430)]
    ],
    [
      'Find the required documents section on a public job listing',
      [find('Required documents'), visible(/Required documents/i), read(450)],
      'https://www.usajobs.gov/job/894410000'
    ],
    [
      'Keep changing a job query while uncertain which job title to use',
      [
        focus('#k'),
        type('software'),
        keys('Control+a'),
        type('computer systems'),
        mark,
        keys('Control+a'),
        type('systems intern'),
        keys('Control+a'),
        type('software trainee')
      ]
    ],
    [
      'Read and reread hiring steps while looking for an exact application attachment',
      [
        find('Required documents'),
        read(480),
        find('attachment portfolio checklist'),
        mark,
        read(-510),
        find('resume attachment format'),
        find('portfolio required documents')
      ],
      'https://www.usajobs.gov/job/894410000'
    ]
  ]),
  ...group('GOVUK', uk, [
    [
      'Open the visa checker and find the nationality field',
      [link(/\/check-uk-visa\/y$/), visible(/What.s your nationality/), ['assert', 'select:visible']]
    ],
    [
      'Choose a hypothetical passport and confirm the selection',
      [
        link(/\/check-uk-visa\/y$/),
        ['select', 'select:visible', 'Singapore'],
        ['selected', 'select:visible', 'singapore'],
        read(240)
      ]
    ],
    [
      'Keep changing the selection when unsure which passport to use',
      [
        link(/\/check-uk-visa\/y$/),
        ['select', 'select:visible', 'Singapore'],
        ['select', 'select:visible', 'Thailand'],
        mark,
        ['select', 'select:visible', 'Singapore'],
        ['select', 'select:visible', 'Malaysia'],
        read(330),
        ['assert', 'select:visible']
      ]
    ],
    [
      'Search the driving-licence page repeatedly for address evidence for an edge case',
      [
        find('change the address'),
        read(490),
        find('temporary residence document'),
        mark,
        find('proof of secondary address'),
        read(-430),
        find('temporary address evidence')
      ],
      'https://www.gov.uk/change-address-driving-licence'
    ]
  ])
].map((scenario, index) => ({ ...scenario, id: String(index + 1).padStart(2, '0') }));
