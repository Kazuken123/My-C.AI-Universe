import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceController } from '../backend/controllers/voice.controller.js';
import { ValidationError, NotFoundError, AIError } from '../backend/core/errors.js';

function createMockRes() {
  const state = {
    statusCode: 200,
    headers: {},
    jsonBody: undefined,
    sentBody: undefined
  };
  const res = {
    state,
    setHeader(name, value) {
      state.headers[name] = value;
    },
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(payload) {
      state.jsonBody = payload;
      return this;
    },
    send(payload) {
      state.sentBody = payload;
      return this;
    }
  };
  return res;
}

describe('VoiceController', () => {
  describe('searchModels', () => {
    it('coerces query params with defaults, sets no-store headers, and returns 200 JSON', async () => {
      const receivedCalls = [];
      const mockService = {
        async searchVoices(params) {
          receivedCalls.push(params);
          return { total: 1, items: [{ id: 'v1', title: 'Kana' }] };
        }
      };
      const controller = new VoiceController(mockService);

      const resDefault = createMockRes();
      await controller.searchModels({ query: {} }, resDefault);

      assert.equal(resDefault.state.statusCode, 200);
      assert.deepEqual(receivedCalls[0], { query: '', language: 'ja', page: 1, pageSize: 18 });
      assert.deepEqual(resDefault.state.jsonBody, {
        success: true,
        total: 1,
        items: [{ id: 'v1', title: 'Kana' }]
      });
      assert.match(resDefault.state.headers['Cache-Control'], /no-store/);
      assert.equal(resDefault.state.headers.Pragma, 'no-cache');
      assert.equal(resDefault.state.headers.Expires, '0');

      const resCustom = createMockRes();
      await controller.searchModels(
        { query: { search: 'Furina', language: 'en', page: '3', pageSize: '10' } },
        resCustom
      );
      assert.equal(resCustom.state.statusCode, 200);
      assert.deepEqual(receivedCalls[1], { query: 'Furina', language: 'en', page: 3, pageSize: 10 });
    });

    it('delegates ValidationError and unexpected errors via handleError', async () => {
      const controller = new VoiceController({
        async searchVoices({ query }) {
          if (query === 'bad') throw new ValidationError('Invalid search query', 'search');
          throw new Error('Upstream exploded');
        }
      });

      const res400 = createMockRes();
      await controller.searchModels({ query: { search: 'bad' } }, res400);
      assert.equal(res400.state.statusCode, 400);
      assert.deepEqual(res400.state.jsonBody, {
        error: { message: 'Invalid search query', field: 'search', code: 400 }
      });

      const res500 = createMockRes();
      await controller.searchModels({ query: { search: 'boom' } }, res500);
      assert.equal(res500.state.statusCode, 500);
      assert.deepEqual(res500.state.jsonBody, {
        error: { message: 'Failed to search voice models', code: 500 }
      });
    });
  });

  describe('createCustomVoice', () => {
    it('forwards payload and returns 201 with voice and model aliases', async () => {
      let captured = null;
      const created = { id: 'custom_123', title: 'My Voice' };
      const controller = new VoiceController({
        async createCustomVoice(payload) {
          captured = payload;
          return created;
        }
      });

      const res = createMockRes();
      await controller.createCustomVoice(
        {
          body: {
            title: 'My Voice',
            description: 'Clear voice sample',
            audioDataUrl: 'data:audio/wav;base64,UklGRg=='
          }
        },
        res
      );

      assert.equal(res.state.statusCode, 201);
      assert.deepEqual(captured, {
        title: 'My Voice',
        description: 'Clear voice sample',
        audioDataUrl: 'data:audio/wav;base64,UklGRg=='
      });
      assert.deepEqual(res.state.jsonBody, {
        success: true,
        voice: created,
        model: created
      });
    });

    it('handles missing req.body and delegates service errors', async () => {
      const controller = new VoiceController({
        async createCustomVoice({ title }) {
          if (!title) throw new ValidationError('Title is required', 'title');
          throw new AIError('Provider unavailable', 503);
        }
      });

      const res400 = createMockRes();
      await controller.createCustomVoice({}, res400);
      assert.equal(res400.state.statusCode, 400);
      assert.equal(res400.state.jsonBody.error.field, 'title');

      const res503 = createMockRes();
      await controller.createCustomVoice({ body: { title: 'Test' } }, res503);
      assert.equal(res503.state.statusCode, 503);
      assert.equal(res503.state.jsonBody.error.message, 'Failed to create custom voice model');
    });
  });

  describe('synthesizeVoice', () => {
    it('streams audio buffer with required security, cache, and hit/miss headers', async () => {
      const calls = [];
      const audioBuffer = Buffer.from([0x49, 0x44, 0x33, 0x01]);
      const controller = new VoiceController({
        async synthesizeMessageVoice(params) {
          calls.push(params);
          if (params.variantIndex === 2) {
            return { audioBuffer, mimeType: 'audio/ogg', cacheHit: true };
          }
          return { audioBuffer, mimeType: '', cacheHit: false };
        }
      });

      const resHit = createMockRes();
      await controller.synthesizeVoice(
        {
          user: { id: 'u_1' },
          body: { sessionId: 's_1', messageId: 'm_1', variantIndex: '2' }
        },
        resHit
      );

      assert.deepEqual(calls[0], {
        userId: 'u_1',
        sessionId: 's_1',
        messageId: 'm_1',
        variantIndex: 2
      });
      assert.equal(resHit.state.statusCode, 200);
      assert.equal(resHit.state.headers['Content-Type'], 'audio/ogg');
      assert.equal(resHit.state.headers['X-Content-Type-Options'], 'nosniff');
      assert.equal(resHit.state.headers['Cache-Control'], 'private, max-age=3600');
      assert.equal(resHit.state.headers['X-Voice-Cache-Hit'], '1');
      assert.deepEqual(resHit.state.sentBody, audioBuffer);

      const resMiss = createMockRes();
      await controller.synthesizeVoice(
        {
          body: { sessionId: 's_1', messageId: 'm_2' }
        },
        resMiss
      );
      assert.deepEqual(calls[1], {
        userId: null,
        sessionId: 's_1',
        messageId: 'm_2',
        variantIndex: null
      });
      assert.equal(resMiss.state.headers['Content-Type'], 'audio/mpeg');
      assert.equal(resMiss.state.headers['X-Voice-Cache-Hit'], '0');
    });

    it('delegates NotFoundError and unexpected synthesis errors via handleError', async () => {
      const controller = new VoiceController({
        async synthesizeMessageVoice({ messageId }) {
          if (messageId === 'missing') throw new NotFoundError('Message not found');
          throw new Error('Disk failure');
        }
      });

      const res404 = createMockRes();
      await controller.synthesizeVoice({ body: { sessionId: 's_1', messageId: 'missing' } }, res404);
      assert.equal(res404.state.statusCode, 404);
      assert.equal(res404.state.jsonBody.error.message, 'Message not found');

      const res500 = createMockRes();
      await controller.synthesizeVoice({ body: { sessionId: 's_1', messageId: 'err' } }, res500);
      assert.equal(res500.state.statusCode, 500);
      assert.equal(res500.state.jsonBody.error.message, 'Voice synthesis failed');
    });
  });
});
