import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNormalizedTurns, buildSystemInstruction } from '../backend/ai/ai-gateway.js';
import { GeminiPort } from '../backend/ai/providers/gemini.js';
import { OpenAICompatiblePort } from '../backend/ai/providers/openaiCompatible.js';
import { ModalGemmaPort } from '../backend/ai/providers/modalGemma.js';
import { ColabGlmPort } from '../backend/ai/providers/colabGlm.js';
import { OllamaPort } from '../backend/ai/providers/ollama.js';
import { ChatController } from '../backend/controllers/chat.controller.js';
import { Character } from '../backend/models/Character.js';
import { Story } from '../backend/models/Story.js';
import { ChatSession } from '../backend/models/ChatSession.js';
import { ChatTurnPipeline } from '../backend/services/chat-turn.pipeline.js';
import { initStoryState, StoryDirectorService } from '../backend/services/story-director.service.js';
import { STORY_OUTPUT_LENGTHS } from '../shared/domain/story-style.js';

const question = 'Where is Sol?';
const voice = 'Terse, with a sailor’s dry wit.';
const character = new Character({
  id: 'char_vere', name: 'Vere', personality: 'Adult guild instructor.',
  speaking_style: voice, example_dialogues: 'Vere: "Mind the tide."'
});
const story = new Story({
  id: 'story_guild', title: 'Knot School', originType: 'original',
  toneStyle: 'Plainspoken adventure', worldPremise: 'Adult adventurers training in a guild.',
  cast: [{ id: 'vere', name: 'Vere', roleTier: 'lead', speechStyle: voice, motivation: 'Finish the lesson.' }],
  arcs: [{ id: 'lesson', title: 'Rope drill', activeCastNames: ['Vere'] }]
});

function checkStyle(system, ensemble) {
  assert.match(system, /requested language/);
  assert.doesNotMatch(system, /grounded English/);
  assert.match(system, /Never sexualize minors or anyone of unclear age/);
  assert.match(system, /Never write dialogue, thoughts, or actions for/);
  assert.match(system, /Finish the thought, sentence and quotation/);
  assert.ok(system.includes(voice));
  if (ensemble) {
    assert.match(system, /evidence from guesses/);
    assert.match(system, /remembered events.*refuse/);
    assert.match(system, /Record only supported changes/);
    assert.match(system, /awaiting an answer/);
    assert.doesNotMatch(system, /40–120|cut-off sentence/);
  } else {
    assert.match(system, /1–3 brief paragraphs.*40–120.*explicit length requests/);
    assert.match(system, /Skip narrator recaps, HUD/);
    assert.doesNotMatch(system, /STORY_STATE|ENSEMBLE SCENE|Daro/);
  }
}

test('compatible ports and local completion keep mode direction even without exemplars', () => {
  for (const ensemble of [true, false]) {
    const subject = ensemble ? story.toJSON() : character.toJSON();
    const options = ensemble ? { mode: 'story', story: subject } : {};
    for (const port of [new OpenAICompatiblePort(), new ColabGlmPort(), new ModalGemmaPort()]) {
      const messages = port.buildMessages(subject, question, [], options);
      assert.equal(messages[0].role, 'system');
      checkStyle(messages[0].content, ensemble);
      assert.equal(messages.at(-1).role, 'user');
      assert.ok(messages.at(-1).content.startsWith(question));
      if (ensemble) {
        assert.match(messages.at(-1).content, /only when none specifies length or format:.*190–270.*3–7 short paragraphs/);
        assert.equal(messages[0].content.includes('Daro'), !(port instanceof ModalGemmaPort));
      }
    }
    const full = new OllamaPort().buildFullPrompt(subject, question, [], options);
    checkStyle(full, ensemble);
    assert.ok(full.endsWith(ensemble ? 'Narrator / Cast:' : 'Vere:'));
  }
});

test('length presets and lab output structure stay independent of ordinary defaults', () => {
  for (const spec of STORY_OUTPUT_LENGTHS) {
    const options = { mode: 'story', storyConfig: { outputLength: spec.id, writingStyle: 'hard_boiled' } };
    const tail = buildNormalizedTurns({ userMsg: question, options }).at(-1).text;
    assert.ok(tail.includes(spec.pacingHint));
    assert.equal(tail.includes('3–7 short paragraphs'), spec.id === 'default');
    assert.match(tail, /Hard-boiled/);
  }
  const languageOnly = buildNormalizedTurns({ userMsg: question, options: {
    mode: 'story', storyConfig: { userNote: 'Viết bằng tiếng Việt.', writingStyle: 'hard_boiled' }
  } }).at(-1).text;
  assert.match(languageOnly, /Viết bằng tiếng Việt\.[\s\S]*Hard-boiled/);
  const lab = buildSystemInstruction(character.toJSON(), { labAlternatives: true });
  assert.match(lab, /every lab alternative a full scene/);
  assert.doesNotMatch(lab, /40–120/);
});

test('a requested recap keeps the player in control without forcing a new beat', () => {
  const options = { mode: 'story', directorBeat: { beatType: 'recap', directorDirective: 'Recall the last drill.' } };
  const tail = buildNormalizedTurns({ userMsg: '/recap', options }).at(-1).text;
  assert.match(tail, /Recap established facts only. No scene advancement or PC control/);
  assert.match(tail, /For scenes only \(not recaps\)/);
  assert.doesNotMatch(tail, /End on an active scene beat/);
});

for (const ensemble of [true, false]) {
  for (const route of ['stream', 'json', 'reroll', ...(ensemble ? ['brief-json', 'brief-reroll'] : [])]) {
    test(`${ensemble ? 'Story' : 'Character'} ${route} carries style through the controller and returns a complete reply`, async () => {
      const stream = route === 'stream';
      const reroll = route.endsWith('reroll');
      const brief = route.startsWith('brief-');
      const userNote = 'Write exactly one short sentence in Vietnamese';
      const storyConfig = brief
        ? { startingArcId: 'lesson', userNote }
        : { startingArcId: 'lesson', writingStyle: 'comic', outputLength: '2x' };
      const state = { ...initStoryState(story, storyConfig), location: 'Guild hall', timeLabel: 'Morning' };
      const session = new ChatSession({
        id: 'session_guild', userId: 'user_guild', provider: 'gemini',
        ...(ensemble ? { mode: 'story', storyId: story.id, storyConfig, narrativeState: { story: state } }
          : { characterId: character.id })
      });
      session.addMessage({ role: 'model', content: '*Vere checks the duty board before the lesson.*' });
      if (reroll) {
        session.addMessage({ role: 'user', content: question });
        session.addMessage({ role: 'model', content: 'Vere: "Try the docks."' });
      }
      const visible = brief ? 'Vere: "Sol đi nhận ca trực ở bến tàu."' : ensemble
        ? '*The paper rustles under Vere’s finger.*\nVere: "Sol’s listed for pier duty. I saw her leave, but I can’t say she got there."\n*Vere offers the practice line, one end still knotted.*'
        : 'Vere: "Pier duty, by the board. Haven’t seen her since breakfast."';
      const raw = ensemble ? visible + '\n[[STORY_STATE:{"location":"Guild hall","time":"Morning","presentCast":["Vere"],"suggestedActions":["Check the knot"]}]]' : visible;
      const calls = [];
      const models = {
        async generateContent(request) {
          calls.push({ method: 'json', request });
          return { text: raw, candidates: [{ finishReason: 'STOP' }] };
        },
        async *generateContentStream(request) {
          calls.push({ method: 'stream', request });
          for (let i = 0; i < raw.length; i += 11) yield { text: raw.slice(i, i + 11) };
          yield { candidates: [{ finishReason: 'STOP' }] };
        }
      };
      const port = new GeminiPort({ clientFactory: () => ({ models }) });
      const send = method => (subject, message, history, options) => {
        assert.equal(options.provider, 'gemini');
        return port[method](subject, message, history, { ...options, modelOverride: 'gemini-3.5-flash' });
      };
      const director = new StoryDirectorService();
      director.evaluateStoryBeat = async ({ storyState }) => ({ storyState, directorBeat: null });
      director.evaluateDirectBeat = async () => ({ directorBeat: null });
      const controller = new ChatController();
      controller.pipeline = new ChatTurnPipeline({
        sessionsRepo: { findById: async () => session, appendMessages: async () => {}, appendVariant: async () => {} },
        charsRepo: { findById: async () => character, incrementInteractions: async () => {} },
        storiesRepo: { findById: async () => story, findMemoriesBySession: async () => [], incrementInteractions: async () => {} },
        personasRepo: { findDefault: async () => null, findById: async () => null },
        memoryService: { retrieveRelevantMemories: async () => [], getSessionStorySummary: async () => '' },
        preferencesService: { forUser: async () => null, forContext: async () => null },
        storyDirector: director, appraiser: { appraise: async () => null }, scheduleBackground: () => {},
        ai: { chat: send('generateChat'), chatStream: send('generateChatStream') }
      });
      const frames = [];
      const res = {
        setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; },
        write(chunk) { if (chunk.startsWith('data: ')) frames.push(JSON.parse(chunk.slice(6))); },
        end() { this.ended = true; }
      };
      await controller.sendChatMessage({
        user: { id: session.userId, role: 'user' }, query: { stream: String(stream) },
        body: {
          sessionId: session.id, directorEffort: 'off',
          ...(ensemble ? { storyId: story.id } : { charId: character.id }),
          ...(reroll ? { regenerate: true, messageId: session.messages.at(-1).id, regenerationInstruction: 'Use the board.' } : { message: question })
        }
      }, res);
      assert.equal(calls.length, 1, JSON.stringify(res.data));
      const [{ method, request }] = calls;
      const system = request.config.systemInstruction;
      const tail = request.contents.at(-1).parts[0].text;
      assert.equal(method, stream ? 'stream' : 'json');
      checkStyle(system, ensemble);
      assert.doesNotMatch(system, /<thought>/);
      assert.ok(tail.startsWith(question));
      if (ensemble) {
        assert.match(tail, /Guild hall.*Morning/);
        if (brief) {
          assert.ok(tail.includes(userNote));
          assert.match(tail, /one-shot regeneration instruction, current player request, session note, then authored style/);
          assert.doesNotMatch(system + tail, /190–270|3–7 short paragraphs/);
          assert.equal(request.config.maxOutputTokens, 1600);
        } else {
          assert.match(tail, /Comic/);
          assert.equal(tail.includes('420–600'), !reroll);
          assert.equal(request.config.maxOutputTokens, 3400);
        }
        assert.doesNotMatch(tail, /3–7 short paragraphs/);
        assert.match(system, /duty roster[\s\S]*ferry stairs[\s\S]*broken rope/);
      } else {
        assert.match(system, /Mind the tide/);
      }
      if (reroll) assert.match(tail, /Use the board/);
      const result = stream ? frames.at(-1) : res.data;
      if (stream) {
        assert.equal(result.done, true);
        assert.equal(frames.map(frame => frame.token).join('').trim(), visible);
      }
      assert.equal(result.response, visible);
      assert.equal(session.messages.at(-1).getSelectedText(), visible);
      if (ensemble) {
        assert.equal(result.storyState.location, 'Guild hall');
        assert.equal(result.storyState.timeLabel, 'Morning');
        assert.deepEqual(result.storyState.lastSuggestedActions, ['Check the knot']);
      }
    });
  }
}
