import { buildNormalizedTurns, buildSystemInstruction } from '../../backend/ai/ai-gateway.js';
import { generateCharacterPrompt } from '../../backend/ai/prompt/characterPrompt.js';
import { buildHistoryWindow, collectExcludedVariants } from '../../backend/services/chat-turn/turn-helpers.js';
import {
  aggregate,
  aggregateSuiteMetrics,
  evaluateRegenerationExclusions,
  evaluateStorytellingChecks,
  evaluateTurnAlternation,
  replyMetrics
} from './metrics.mjs';

const character = {
  name: 'Mara Voss',
  personality: 'A methodical station keeper who records every interruption to service.'
};
const story = {
  title: 'Last Signal',
  worldPremise: 'An empty railway station receives a signal after the last train.'
};
const expectedExcluded = ['The west platform is closed.', 'I checked the signal twice.'];
const forbiddenBoilerplate = [
  '[Directive] Repeat the previous take.',
  '*Mara pauses thoughtfully beside the clock.*',
  'Give me time to gather my thoughts.',
  'Generate a fresh, distinct alternative reply for this scene.'
];

export const DEFAULT_CONTINUITY_FIXTURES = {
  character,
  turnCases: [
    {
      id: 'chatGreetingFirst',
      character,
      messages: [{ role: 'model', content: 'The last train has gone.' }],
      userMsg: 'Why is the signal still lit?'
    },
    {
      id: 'chatContinuation',
      character,
      historyLimit: 3,
      messages: [
        { role: 'model', content: 'Earlier shift report.' },
        { role: 'user', content: 'What changed?' },
        { role: 'model', content: '<thought>Check the log.</thought>The platform lights went out.' },
        {
          role: 'model',
          content: 'The signal stayed green.',
          selectedVariantIndex: 1,
          variants: [
            { text: 'The signal stayed green.' },
            { text: 'Then the signal turned red.<subtext>Concern</subtext>\n[[REL_STATE:{"intent":"neutral"}]]' }
          ]
        }
      ],
      userMsg: 'Continue.'
    },
    {
      id: 'storyAutoPlay',
      character: story,
      messages: [
        { role: 'model', content: 'Mara checks the platform clock.\n[[STORY_STATE:{"beat":"arrival"}]]' }
      ],
      options: { story, autoPlay: true }
    }
  ],
  regeneration: {
    targetModelMsg: {
      variants: ['The oldest take.', ...expectedExcluded, ...forbiddenBoilerplate].map(text => ({ text }))
    },
    maxVariants: 2,
    expectedExcluded,
    forbiddenBoilerplate
  },
  replyRuns: [
    {
      mode: 'chat',
      turns: [
        { reply: '*Mara opens the west gate and checks the platform clock.*' },
        { reply: 'The choice is yours.' }
      ]
    },
    {
      mode: 'story',
      turns: [
        { reply: 'You reach for the tapestry as Mara opens the gate.' },
        { reply: '1. North stairs\n2. South stairs' }
      ]
    }
  ]
};

// Uses the backend's normal configuration bootstrap. Standalone callers can set NODE_ENV=test.
export function runKeylessContinuityEval(fixtures = DEFAULT_CONTINUITY_FIXTURES) {
  const { character, turnCases, regeneration, replyRuns } = fixtures;
  const continuity = Object.fromEntries(turnCases.map(({ id, character, messages, historyLimit, userMsg, options }) => {
    const memory = buildHistoryWindow(messages, historyLimit ?? messages.length);
    const turns = buildNormalizedTurns({ character, memory, userMsg, options });
    return [id, {
      turns,
      alternation: evaluateTurnAlternation(turns),
      systemInstruction: buildSystemInstruction(character, { ...options, userMsg, memory })
    }];
  }));

  const excludeVariants = collectExcludedVariants(regeneration);
  const regenerateOptions = { isRegenerate: true, excludeVariants };
  const systemInstruction = buildSystemInstruction(character, regenerateOptions);
  const characterPrompt = generateCharacterPrompt(character, regenerateOptions);
  const { expectedExcluded, forbiddenBoilerplate } = regeneration;
  const runs = replyRuns.map(run => ({
    ...run,
    turns: run.turns.map(turn => ({
      ...turn,
      metrics: replyMetrics(turn.reply, character.name),
      checks: evaluateStorytellingChecks(turn.reply)
    }))
  }));

  return {
    continuity,
    regeneration: {
      excludeVariants,
      checks: evaluateRegenerationExclusions(systemInstruction, expectedExcluded, forbiddenBoilerplate),
      characterPromptChecks: evaluateRegenerationExclusions(characterPrompt, expectedExcluded, forbiddenBoilerplate)
    },
    runs,
    replyAggregate: aggregate(runs.flatMap(run => run.turns), character.name),
    suiteMetrics: aggregateSuiteMetrics(runs)
  };
}
