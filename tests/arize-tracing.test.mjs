import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-node';
import { SpanStatusCode } from '@opentelemetry/api';

import {
  initTracing,
  shutdownTracing,
  resetTracingForTests,
  isTracingEnabled,
  getTracingConfig,
  resolveTracingConfig,
  withSpan,
  withSyncSpan,
  withAsyncGeneratorSpan,
  recordLlmMetadataOnActiveSpan,
  DEFAULT_ARIZE_OTLP_ENDPOINT,
  DEFAULT_ARIZE_PROJECT_NAME,
  OpenInferenceSpanKind,
  SemanticConventions,
  SEMRESATTRS_PROJECT_NAME
} from '../backend/core/tracing.js';
import { AIGateway, buildSystemInstruction } from '../backend/ai/ai-gateway.js';
import { ChatTurnPipeline } from '../backend/services/chat-turn.pipeline.js';
import { StoryDirectorService } from '../backend/services/story-director.service.js';
import { Character } from '../backend/models/Character.js';
import { ChatSession } from '../backend/models/ChatSession.js';
import { Story } from '../backend/models/Story.js';

function getParentSpanId(span) {
  return span.parentSpanContext?.spanId ?? span.parentSpanId ?? null;
}

describe('Arize AX OpenTelemetry / OpenInference Tracing', () => {
  afterEach(async () => {
    await resetTracingForTests();
  });

  describe('Configuration & Safe No-Op Behavior', () => {
    it('resolves defaults and env overrides cleanly', () => {
      const empty = resolveTracingConfig({});
      assert.equal(empty.enabled, false);
      assert.equal(empty.projectName, DEFAULT_ARIZE_PROJECT_NAME);
      assert.equal(empty.endpoint, DEFAULT_ARIZE_OTLP_ENDPOINT);

      const partial = resolveTracingConfig({ ARIZE_SPACE_ID: 'space-123' });
      assert.equal(partial.enabled, false);

      const full = resolveTracingConfig({
        ARIZE_SPACE_ID: ' space-123 ',
        ARIZE_API_KEY: ' key-abc ',
        ARIZE_PROJECT_NAME: ' my-prod-project ',
        ARIZE_OTLP_ENDPOINT: ' https://custom-otlp.example.com/v1/traces '
      });
      assert.equal(full.enabled, true);
      assert.equal(full.spaceId, 'space-123');
      assert.equal(full.apiKey, 'key-abc');
      assert.equal(full.projectName, 'my-prod-project');
      assert.equal(full.endpoint, 'https://custom-otlp.example.com/v1/traces');
    });

    it('safely no-ops when ARIZE_SPACE_ID / ARIZE_API_KEY are unset', async () => {
      const status = initTracing({ env: {} });
      assert.equal(status.enabled, false);
      assert.equal(status.reason, 'missing_credentials');
      assert.equal(isTracingEnabled(), false);

      const asyncRes = await withSpan('noop.async', { kind: OpenInferenceSpanKind.CHAIN }, async (span) => {
        span.setAttribute('foo', 'bar');
        return 'ok-async';
      });
      assert.equal(asyncRes, 'ok-async');

      const syncRes = withSyncSpan('noop.sync', { kind: OpenInferenceSpanKind.RETRIEVER }, (span) => {
        span.setAttributes({ count: 3 });
        return 42;
      });
      assert.equal(syncRes, 42);

      const chunks = [];
      for await (const c of withAsyncGeneratorSpan('noop.stream', { kind: OpenInferenceSpanKind.LLM }, async function* () {
        yield 'hello ';
        yield 'world';
      })) {
        chunks.push(c);
      }
      assert.deepEqual(chunks, ['hello ', 'world']);
    });

    it('sets Arize AX resource attributes (model_id, openinference.project.name, service.name) and redacts apiKey', async () => {
      const exporter = new InMemorySpanExporter();
      const status = initTracing({
        exporter,
        spaceId: 'space-xyz',
        apiKey: 'secret-api-key',
        projectName: 'cai-universe-staging',
        endpoint: 'https://otlp.arize.com/v1/traces'
      });

      assert.equal(status.enabled, true);
      assert.equal(isTracingEnabled(), true);
      assert.equal(getTracingConfig().apiKey, '[REDACTED]');

      await withSpan('probe.span', { kind: OpenInferenceSpanKind.CHAIN }, async () => 'done');

      const spans = exporter.getFinishedSpans();
      assert.equal(spans.length, 1);
      const resAttrs = spans[0].resource.attributes;
      assert.equal(resAttrs['service.name'], 'cai-universe-staging');
      assert.equal(resAttrs.model_id, 'cai-universe-staging');
      assert.equal(resAttrs[SEMRESATTRS_PROJECT_NAME], 'cai-universe-staging');
    });
  });

  describe('Fault Isolation & Error Handling', () => {
    it('never breaks execution when span processor throws internally', async () => {
      const brokenProcessor = {
        onStart() {
          throw new Error('exporter boom onStart');
        },
        onEnd() {
          throw new Error('exporter boom onEnd');
        },
        forceFlush() {
          return Promise.resolve();
        },
        shutdown() {
          return Promise.reject(new Error('shutdown boom'));
        }
      };

      const status = initTracing({ spanProcessor: brokenProcessor, force: true });
      assert.equal(status.enabled, true);

      const result = await withSpan('resilient.op', { kind: OpenInferenceSpanKind.CHAIN }, async (span) => {
        span.setAttribute('ok', true);
        return 'still-works';
      });
      assert.equal(result, 'still-works');

      const streamOut = [];
      for await (const chunk of withAsyncGeneratorSpan('resilient.stream', { kind: OpenInferenceSpanKind.LLM }, async function* () {
        yield 'token-1';
        yield 'token-2';
      })) {
        streamOut.push(chunk);
      }
      assert.deepEqual(streamOut, ['token-1', 'token-2']);

      // shutdownTracing must also never throw
      await shutdownTracing();
      assert.equal(isTracingEnabled(), false);
    });

    it('records error status on span while propagating business errors unmodified', async () => {
      const exporter = new InMemorySpanExporter();
      initTracing({ exporter, force: true });

      const businessErr = new Error('upstream validation failure');
      await assert.rejects(
        () => withSpan('failing.op', { kind: OpenInferenceSpanKind.CHAIN }, async () => {
          throw businessErr;
        }),
        (err) => err === businessErr
      );

      const spans = exporter.getFinishedSpans();
      assert.equal(spans.length, 1);
      assert.equal(spans[0].status.code, SpanStatusCode.ERROR);
      assert.equal(spans[0].status.message, 'upstream validation failure');
    });
  });

  describe('Chat Mode End-to-End Instrumentation', () => {
    let exporter;

    beforeEach(() => {
      exporter = new InMemorySpanExporter();
      initTracing({ exporter, projectName: 'cai-test-chat', force: true });
    });

    it('emits parent turn.chat span with memory retrieval, appraisal, and LLM child spans', async () => {
      const character = new Character({
        id: 'char_trace_1',
        name: 'Kana',
        personality: 'Sharp, observant',
        greeting: 'Hello.'
      });
      const session = new ChatSession({
        id: 'sess_chat_1',
        userId: 'user_42',
        characterId: character.id,
        provider: 'gemini'
      });

      const gateway = new AIGateway({
        ports: {
          gemini: {
            async generateChat() {
              recordLlmMetadataOnActiveSpan({
                provider: 'gemini',
                model: 'gemini-3.5-flash-lite',
                promptTokens: 120,
                completionTokens: 45,
                totalTokens: 165,
                finishReason: 'STOP'
              });
              return '*Kana nods thoughtfully.*\nKana: "I remember that."';
            }
          }
        }
      });

      const bgTasks = [];
      const pipeline = new ChatTurnPipeline({
        charsRepo: {
          async findById() { return character; },
          async incrementInteractions() {}
        },
        sessionsRepo: {
          async findById() { return session; },
          async appendMessages() {}
        },
        personasRepo: {
          async findById() { return null; },
          async findDefault() { return { id: 'persona_default', toJSON: () => ({ id: 'persona_default', name: 'Alex' }) }; }
        },
        memoryService: {
          async retrieveRelevantMemories() { return [{ id: 'mem_1', content: 'Alex likes coffee.' }]; },
          async getSessionStorySummary() { return 'They met at a cafe.'; },
          async detectAndStoreFromTurn() {},
          async updateRollingStorySummary() {}
        },
        appraiser: {
          async appraise() {
            return {
              intent: 'affection_or_support',
              userEffort: 'meaningful',
              contextStakes: 'shared_moment',
              evidence: 'Thanks for waiting for me.',
              reason: 'User said: "Thanks for waiting for me."',
              mood: 'Warm',
              intensity: 0.6,
              affinityDelta: 2,
              trustDelta: 1,
              strainDelta: 0,
              memories: [],
              scene: null
            };
          }
        },
        preferencesService: {
          async forContext() { return null; }
        },
        ai: gateway,
        scheduleBackground: (fn) => { bgTasks.push(Promise.resolve().then(fn)); }
      });

      const result = await pipeline.executeTurn({
        userId: 'user_42',
        charId: character.id,
        sessionId: session.id,
        message: 'Thanks for waiting for me.',
        stream: false
      });

      assert.ok(result.response.includes('I remember that.'));
      await Promise.all(bgTasks);

      const spans = exporter.getFinishedSpans();
      const byName = new Map(spans.map(s => [s.name, s]));

      const turnSpan = byName.get('turn.chat');
      const memSpan = byName.get('turn.memory_retrieval');
      const appraisalSpan = byName.get('turn.appraisal');
      const lookaheadAppraisalSpan = byName.get('turn.appraisal.lookahead');
      const llmSpan = byName.get('llm.chat');

      assert.ok(turnSpan, 'expected turn.chat parent span');
      assert.ok(memSpan, 'expected turn.memory_retrieval child span');
      assert.ok(appraisalSpan, 'expected turn.appraisal child span');
      assert.ok(lookaheadAppraisalSpan, 'expected turn.appraisal.lookahead post-turn span');
      assert.ok(llmSpan, 'expected llm.chat child span');

      const traceId = turnSpan.spanContext().traceId;
      const turnSpanId = turnSpan.spanContext().spanId;

      assert.equal(turnSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.CHAIN);
      assert.equal(turnSpan.attributes['turn.mode'], 'chat');
      assert.equal(turnSpan.attributes['turn.kind'], 'standard');
      assert.equal(turnSpan.attributes['turn.streaming'], false);
      assert.equal(turnSpan.attributes[SemanticConventions.SESSION_ID], 'sess_chat_1');
      assert.equal(turnSpan.attributes[SemanticConventions.USER_ID], 'user_42');
      assert.equal(turnSpan.attributes['character.id'], 'char_trace_1');
      assert.equal(typeof turnSpan.attributes['turn.latency_ms'], 'number');
      assert.equal(turnSpan.attributes['turn.memories_used'], 1);

      assert.equal(memSpan.spanContext().traceId, traceId);
      assert.equal(getParentSpanId(memSpan), turnSpanId);
      assert.equal(memSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.RETRIEVER);
      assert.equal(memSpan.attributes['retrieval.mode'], 'chat');
      assert.equal(memSpan.attributes['retrieval.documents_count'], 1);
      assert.equal(memSpan.attributes['retrieval.has_story_summary'], true);

      assert.equal(appraisalSpan.spanContext().traceId, traceId);
      assert.equal(getParentSpanId(appraisalSpan), turnSpanId);
      assert.equal(appraisalSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.EVALUATOR);
      assert.equal(appraisalSpan.attributes['appraisal.mode'], 'lookahead');
      assert.equal(appraisalSpan.attributes['appraisal.status'], 'pending');

      assert.equal(lookaheadAppraisalSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.EVALUATOR);
      assert.equal(lookaheadAppraisalSpan.attributes['appraisal.status'], 'verified');
      assert.equal(lookaheadAppraisalSpan.attributes['appraisal.intent'], 'affection_or_support');

      assert.equal(llmSpan.spanContext().traceId, traceId);
      assert.equal(getParentSpanId(llmSpan), turnSpanId);
      assert.equal(llmSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.LLM);
      assert.equal(llmSpan.attributes[SemanticConventions.LLM_PROVIDER], 'gemini');
      assert.equal(llmSpan.attributes[SemanticConventions.LLM_MODEL_NAME], 'gemini-3.5-flash-lite');
      assert.equal(llmSpan.attributes[SemanticConventions.LLM_TOKEN_COUNT_PROMPT], 120);
      assert.equal(llmSpan.attributes[SemanticConventions.LLM_TOKEN_COUNT_COMPLETION], 45);
      assert.equal(llmSpan.attributes[SemanticConventions.LLM_TOKEN_COUNT_TOTAL], 165);
      assert.equal(llmSpan.attributes['llm.finish_reason'], 'STOP');
    });

    it('emits streaming llm.chat_stream span with TTFT and chunk metadata', async () => {
      const character = new Character({ id: 'char_stream_1', name: 'Aqua' });
      const session = new ChatSession({ id: 'sess_stream_1', userId: 'u1', characterId: character.id, provider: 'gemini' });

      const gateway = new AIGateway({
        ports: {
          gemini: {
            async *generateChatStream() {
              yield '*Aqua glances over.* ';
              yield 'Aqua: "Let us go."';
            }
          }
        }
      });

      const pipeline = new ChatTurnPipeline({
        charsRepo: { async findById() { return character; }, async incrementInteractions() {} },
        sessionsRepo: { async findById() { return session; }, async appendMessages() {} },
        personasRepo: { async findById() { return null; }, async findDefault() { return null; } },
        memoryService: {
          async retrieveRelevantMemories() { return []; },
          async getSessionStorySummary() { return ''; },
          async detectAndStoreFromTurn() {},
          async updateRollingStorySummary() {}
        },
        appraiser: { async appraise() { return null; } },
        preferencesService: { async forContext() { return null; } },
        ai: gateway,
        scheduleBackground: () => {}
      });

      const received = [];
      const res = await pipeline.executeTurn(
        { userId: 'u1', charId: character.id, sessionId: session.id, message: 'Ready?', stream: true },
        { onToken: (tok) => received.push(tok) }
      );
      assert.ok(res.response.includes('Let us go.'));
      assert.ok(received.length > 0);

      const spans = exporter.getFinishedSpans();
      const turnSpan = spans.find(s => s.name === 'turn.chat');
      const streamSpan = spans.find(s => s.name === 'llm.chat_stream');

      assert.ok(turnSpan);
      assert.ok(streamSpan);
      assert.equal(turnSpan.attributes['turn.streaming'], true);
      assert.equal(getParentSpanId(streamSpan), turnSpan.spanContext().spanId);
      assert.equal(streamSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.LLM);
      assert.equal(streamSpan.attributes['llm.streaming'], true);
      assert.equal(streamSpan.attributes['llm.chunk_count'], 2);
      assert.equal(typeof streamSpan.attributes['llm.ttft_ms'], 'number');
    });
  });

  describe('Story Mode End-to-End Instrumentation', () => {
    let exporter;

    beforeEach(() => {
      exporter = new InMemorySpanExporter();
      initTracing({ exporter, projectName: 'cai-test-story', force: true });
    });

    it('emits parent turn.story span with memory, Plot Director, nested director LLM, lorebook, and generation LLM spans', async () => {
      const story = new Story({
        id: 'story_trace_1',
        title: 'Starlight Academy',
        originType: 'original',
        worldPremise: 'A floating academy above the clouds.',
        visibility: 'public',
        cast: [
          { id: 'npc_1', name: 'Sera', roleTier: 'lead', personality: 'Calm strategist' },
          { id: 'npc_2', name: 'Ren', roleTier: 'supporting', personality: 'Impulsive scout' }
        ],
        lorebooks: [
          {
            id: 'lore_crystal',
            title: 'Aether Crystal',
            keywords: ['crystal', 'aether'],
            content: 'The Aether Crystal powers the academy observatory.',
            priority: 9
          }
        ]
      });

      const directorGateway = new AIGateway({
        ports: {
          gemini: {
            async generateRaw() {
              recordLlmMetadataOnActiveSpan({
                provider: 'gemini',
                model: 'gemini-3.1-flash-lite',
                promptTokens: 80,
                completionTokens: 30,
                totalTokens: 110,
                finishReason: 'STOP'
              });
              return JSON.stringify({
                beatType: 'npc_entrance',
                label: 'Ren Arrives',
                activatedCastIds: ['npc_2'],
                eventHook: null,
                directorDirective: 'Bring Ren into the observatory with urgent news about the crystal.',
                triggeredMilestone: null,
                divergenceDelta: 0,
                tensionDelta: 4
              });
            },
            async generateChat(subject, userMsg, memory, options) {
              // Exercise compileStorySystemPrompt (triggers dynamic lorebook retrieval span)
              buildSystemInstruction(subject, { ...options, userMsg, memory, provider: 'gemini', model: 'gemini-3.5-flash-lite' });
              recordLlmMetadataOnActiveSpan({
                provider: 'gemini',
                model: 'gemini-3.5-flash-lite',
                promptTokens: 310,
                completionTokens: 95,
                totalTokens: 405,
                finishReason: 'STOP'
              });
              return '*Ren bursts through the observatory doors.*\n**Ren**: "The Aether Crystal is flickering!"\n[[STORY_STATE:{"location":"Observatory","time":"Dusk","presentCast":["Sera","Ren"],"npcDeltas":{},"eventUpdate":"","divergenceDelta":0,"tensionDelta":2}]]';
            }
          }
        }
      });

      const storyDirector = new StoryDirectorService({ ai: directorGateway });
      const initialStoryState = storyDirector.initStoryState(story.toJSON(), {});
      initialStoryState.presentCastIds = ['npc_1'];
      initialStoryState.presentCastNames = ['Sera'];

      const session = new ChatSession({
        id: 'sess_story_1',
        userId: 'user_99',
        characterId: null,
        mode: 'story',
        storyId: story.id,
        provider: 'gemini',
        narrativeState: { story: initialStoryState }
      });

      const bgTasks = [];
      const pipeline = new ChatTurnPipeline({
        storiesRepo: {
          async findById() { return story; },
          async findMemoriesBySession() { return [{ id: 'sm_1', content: 'Sera warned about the crystal.' }]; },
          async incrementInteractions() {},
          async saveMemory() {}
        },
        sessionsRepo: {
          async findById() { return session; },
          async appendMessages() {}
        },
        personasRepo: {
          async findById() { return null; },
          async findDefault() { return null; }
        },
        storyDirector,
        ai: directorGateway,
        scheduleBackground: (fn) => { bgTasks.push(Promise.resolve().then(fn)); }
      });

      const res = await pipeline.executeTurn({
        userId: 'user_99',
        storyId: story.id,
        sessionId: session.id,
        message: 'I inspect the Aether Crystal in the observatory.',
        stream: false
      });

      assert.ok(res.response.includes('Aether Crystal'));
      await Promise.all(bgTasks);

      const spans = exporter.getFinishedSpans();
      const turnSpan = spans.find(s => s.name === 'turn.story');
      const memSpan = spans.find(s => s.name === 'turn.memory_retrieval');
      const directorSpan = spans.find(s => s.name === 'turn.plot_director');
      const directorLookaheadSpan = spans.find(s => s.name === 'turn.plot_director.lookahead');
      const directorLlmSpan = spans.find(s => s.name === 'llm.generate_structured');
      const loreSpan = spans.find(s => s.name === 'turn.lorebook_retrieval');
      const chatLlmSpan = spans.find(s => s.name === 'llm.chat');

      assert.ok(turnSpan, 'expected turn.story parent span');
      assert.ok(memSpan, 'expected turn.memory_retrieval child span');
      assert.ok(directorSpan, 'expected turn.plot_director child span');
      assert.ok(directorLookaheadSpan, 'expected turn.plot_director.lookahead post-turn span');
      assert.ok(directorLlmSpan, 'expected llm.generate_structured child span under Plot Director lookahead');
      assert.ok(loreSpan, 'expected turn.lorebook_retrieval child span');
      assert.ok(chatLlmSpan, 'expected llm.chat child span');

      const traceId = turnSpan.spanContext().traceId;
      const turnSpanId = turnSpan.spanContext().spanId;

      assert.equal(turnSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.CHAIN);
      assert.equal(turnSpan.attributes['turn.mode'], 'story');
      assert.equal(turnSpan.attributes['turn.kind'], 'standard');
      assert.equal(turnSpan.attributes['story.id'], 'story_trace_1');
      assert.equal(turnSpan.attributes[SemanticConventions.SESSION_ID], 'sess_story_1');
      assert.equal(typeof turnSpan.attributes['story.director_beat_type'], 'string');
      assert.equal(typeof turnSpan.attributes['turn.latency_ms'], 'number');

      assert.equal(memSpan.spanContext().traceId, traceId);
      assert.equal(getParentSpanId(memSpan), turnSpanId);
      assert.equal(memSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.RETRIEVER);
      assert.equal(memSpan.attributes['retrieval.mode'], 'story');
      assert.equal(memSpan.attributes['retrieval.documents_count'], 1);

      assert.equal(directorSpan.spanContext().traceId, traceId);
      assert.equal(getParentSpanId(directorSpan), turnSpanId);
      assert.equal(directorSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.CHAIN);
      assert.equal(directorSpan.attributes['director.needs_director'], true);
      assert.equal(directorSpan.attributes['director.used_llm'], false);

      assert.equal(directorLookaheadSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.CHAIN);
      assert.equal(directorLookaheadSpan.attributes['director.used_llm'], true);
      assert.equal(directorLookaheadSpan.attributes['director.beat_type'], 'npc_entrance');
      assert.equal(directorLookaheadSpan.attributes['director.activated_cast_count'], 1);

      assert.equal(directorLlmSpan.spanContext().traceId, directorLookaheadSpan.spanContext().traceId);
      assert.equal(getParentSpanId(directorLlmSpan), directorLookaheadSpan.spanContext().spanId);
      assert.equal(directorLlmSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.LLM);
      assert.equal(directorLlmSpan.attributes[SemanticConventions.LLM_MODEL_NAME], 'gemini-3.1-flash-lite');
      assert.equal(directorLlmSpan.attributes[SemanticConventions.LLM_TOKEN_COUNT_TOTAL], 110);

      assert.equal(loreSpan.spanContext().traceId, traceId);
      assert.equal(loreSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.RETRIEVER);
      assert.equal(loreSpan.attributes['retrieval.mode'], 'story_lorebook');
      assert.ok(loreSpan.attributes['retrieval.documents_count'] >= 1);

      assert.equal(chatLlmSpan.spanContext().traceId, traceId);
      assert.equal(getParentSpanId(chatLlmSpan), turnSpanId);
      assert.equal(chatLlmSpan.attributes[SemanticConventions.OPENINFERENCE_SPAN_KIND], OpenInferenceSpanKind.LLM);
      assert.equal(chatLlmSpan.attributes['turn.mode'], 'story');
      assert.equal(chatLlmSpan.attributes[SemanticConventions.LLM_TOKEN_COUNT_TOTAL], 405);
    });
  });
});
