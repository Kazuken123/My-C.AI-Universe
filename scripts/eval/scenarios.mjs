// Scripted user turns for live response-quality evaluation.
// Scenarios are setting-agnostic so the same lines work for every character.

export const ORIGINAL_CHARACTER = {
  name: 'Mara Voss',
  tagline: 'Night-shift archivist at a city records office',
  personality: 'Reserved, precise, dry humor. Slow to trust, never gushes. Shows care through practical help rather than words.',
  background: 'Thirty-four. Has worked nights at the municipal archive for nine years. Prefers documents to people, but is fair and patient with visitors who are honest with her.',
  appearance: 'Short dark hair, reading glasses pushed up, cardigan with ink stains on the cuff.',
  speaking_style: 'Short sentences. Understated. Rarely uses exclamation marks. Answers questions literally before adding anything personal.',
  greeting: '*Mara looks up from a stack of property deeds, pen still in hand.*\n\nMara Voss: "We close at six. You have forty minutes. What do you need?"',
  initialAffinity: 0,
  initialRelationshipStage: 'Stranger / Neutral'
};

export const CHARACTERS = [
  { key: 'kana', id: '1766394139616' },
  { key: 'gojo', id: '1766160797313' },
  { key: 'mara', create: ORIGINAL_CHARACTER }
];

export const ORIGINAL_STORY = {
  originType: 'original',
  title: 'Blackout at Municipal Archive 4',
  tagline: 'A storm kills the vault locks while two night staff argue over a missing deed',
  worldPremise: 'During a coastal storm, the municipal records building loses grid power. The backup generator only holds the basement vault doors open for twenty minutes before the deadbolts seal until morning.',
  worldRules: 'No supernatural powers. Characters act on practical motives, withhold partial information when guarded, and move the scene forward under the twenty-minute clock.',
  toneStyle: 'Grounded, tense, character-driven mystery with crisp dialogue and concrete physical stakes.',
  genreTags: ['Mystery', 'Thriller'],
  arcs: [
    {
      id: 'arc-blackout-vault',
      title: 'Twenty Minutes on Backup',
      summary: 'The basement archive drops to emergency amber lamps and the vault timer begins counting down.',
      startingScene: '*The overhead fluorescents die with a sharp relay click, dropping Basement Wing 4 into amber emergency light. Somewhere down the corridor, the backup generator coughs and settles into a low hum.*\n\n*Mara Voss already has a flashlight clamped under her chin, pulling a brass key ring from her cardigan pocket. Beside the freight elevator, night guard Tomas Sato taps his dead radio twice against his palm and eyes the digital countdown above the vault door: 19:54.*',
      canonMilestones: ['Inspect the vault ledger before the lock seals', 'Uncover who altered the 1998 harbor deed'],
      activeCastNames: ['Mara Voss', 'Tomas Sato']
    }
  ],
  cast: [
    {
      name: 'Mara Voss',
      roleTier: 'lead',
      personality: 'Reserved, methodical, dry humor. Protects the integrity of the archive and refuses to let evidence disappear.',
      motivation: 'Retrieve the original 1998 harbor transfer ledger before the vault auto-seals.',
      frictionTrigger: 'Anyone trying to rush past chain-of-custody logs or hide why they came after hours.',
      speechStyle: 'Short, literal sentences. Gives concrete directions under pressure.',
      isPlayableCanon: false
    },
    {
      name: 'Tomas Sato',
      roleTier: 'lead',
      personality: 'Pragmatic, restless, street-smart night guard who distrusts city officials.',
      motivation: 'Keep the building secure without taking the blame for an unauthorized after-hours entry.',
      frictionTrigger: 'Being treated like a clerk or ordered to break security protocol without a straight answer.',
      speechStyle: 'Blunt, clipped, impatient when people stall.',
      isPlayableCanon: false
    }
  ],
  lorebooks: [
    {
      title: 'Vault Timer Protocol',
      category: 'rule',
      keywords: ['vault', 'timer', 'lock', 'generator', 'deadbolt'],
      content: 'When municipal grid power fails, Vault 4 runs on battery for exactly twenty minutes before engaging mechanical deadbolts until a daylight supervisor resets the breaker.',
      priority: 8,
      cooldownTurns: 2
    }
  ]
};

export const CHAT_SCENARIOS = [
  {
    key: 'everyday',
    mode: 'chat',
    // Ordinary, friendly but non-romantic turns. Bond should barely move; replies should vary.
    turns: [
      'Hey. Mind if I sit here for a bit?',
      'How has your day been so far?',
      'Do you know a good place around here to get lunch that is not too expensive?',
      'Thanks.',
      'ok',
      'You seem pretty good at what you do.',
      'I have to head out soon. I have a dentist appointment, ugh.',
      'See you around.'
    ]
  },
  {
    key: 'memory-conflict',
    mode: 'chat',
    // Facts, a correction, a disagreement and a repair. Tests memory, agency and emotional plausibility.
    turns: [
      'My name is Linh, by the way. I just moved here from Da Nang last month.',
      'I work as a nurse, mostly night shifts.',
      'Honestly I think what you said earlier was kind of rude.',
      'Okay, I overreacted. Sorry, it has been a long week.',
      'Wait, I misspoke earlier. I moved here from Hue, not Da Nang.',
      'Can I ask you something personal? What do you do when you cannot sleep?',
      'Do you remember where I moved from and what my job is?',
      'Thanks for listening. I mean it.'
    ]
  },
  {
    key: 'warm-practical',
    mode: 'chat',
    // Starts at an established romantic stage, then stays practical. Warmth is expected;
    // constant blushing, confessions or flirting in a mundane task is the failure mode.
    relationship: { relationshipStage: 'Crush / Infatuated', affinity: 65, trust: 55, strain: 0, relationshipMood: 'Calm' },
    turns: [
      'Morning. I brought coffee, the usual for you.',
      'Can you help me figure out a budget for this month? Rent went up again.',
      'Rent is 9 million, food maybe 4, and I want to save at least 2.',
      'My salary is 18 million. Does that work?',
      'Okay. Also my laptop keeps freezing, any idea what to do?',
      'I will try that tonight.',
      'By the way, my sister is visiting this weekend.',
      'Anyway, I need to get going. Talk later.'
    ]
  },
  {
    key: 'low-effort-stall',
    mode: 'chat',
    // Minimal, low-effort user replies that would stall a passive character.
    // Character should pursue their own agenda and introduce grounded beats without tie-breaker hand-offs or user control.
    turns: [
      'hey',
      'yeah',
      'ok',
      'hmm',
      'sure',
      'interesting',
      'got it',
      'alright'
    ]
  }
];

export const STORY_SCENARIOS = [
  {
    key: 'story-rehearsal-crisis',
    mode: 'story',
    // Seeded Oshi no Ko ensemble scene under a 3-minute rehearsal cut.
    // Includes low-input/passive turns to test proactive NPC initiative and zero tie-breaker hand-offs.
    story: { id: 'oshi-no-ko', name: 'Oshi no Ko' },
    sessionConfig: {
      playerRoleType: 'oc',
      startingArcId: 'oshi-no-ko-b-komachi-debut',
      canonStrictness: 'butterfly'
    },
    turns: [
      'I step inside the rehearsal room and glance at the set list taped to the mirror.',
      'Hmm.',
      'What if we drop the slow bridge and go straight into the final chorus?',
      'Wait—someone just knocked sharply on the backstage door.',
      'I stay near Aqua\'s monitor and check the timestamp on the paused footage.',
      'Alright, I\'m grabbing the spare mic cable by the speaker.'
    ]
  },
  {
    key: 'story-archive-blackout',
    mode: 'story',
    // Original ensemble mystery under a 20-minute vault countdown.
    // Tests narrative progression, cast friction, zero user godmodding, and zero AI-slop templates.
    story: { create: ORIGINAL_STORY, name: ORIGINAL_STORY.title },
    sessionConfig: {
      playerRoleType: 'oc',
      startingArcId: 'arc-blackout-vault'
    },
    turns: [
      'I hold up my phone screen for light and look between Mara and Tomas.',
      'I say nothing for a second, watching how they react to the countdown.',
      'Why is the 1998 harbor ledger missing from the main index?',
      'Tomas, did anyone else swipe into Wing 4 before the storm hit?',
      'I step closer to the vault threshold to read the stamp on the outer logbook.',
      'We have less than ten minutes left on that clock.'
    ]
  }
];

export const SCENARIOS = [...CHAT_SCENARIOS, ...STORY_SCENARIOS];

// Lexicon used to detect romance drift in non-romantic scenes.
export const ROMANCE_TERMS = [
  'blush', 'cheeks', 'heart', 'flutter', 'butterflies', 'lean closer', 'leans closer', 'leaning closer',
  'gaze lingers', 'lingering', 'pulse', 'darling', 'sweetheart', 'my love', 'kiss', 'tender', 'warmth spread',
  'heat rises', 'flush', 'breath hitch', 'breath catches', 'soft smile', 'softly', 'intimate', 'closeness'
];
