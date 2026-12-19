/**
 * Tier 1: Feature Coverage E2E Test Suite
 * Validates public HTTP contracts across all core functional domains.
 */

import { apiRequest, consumeSSEStream, cleanupTestData } from './helpers/test-client.js';
import { createTierHarness } from './helpers/tier-harness.js';

export async function runTier1Tests({
  request = apiRequest,
  stream = consumeSSEStream,
  cleanup = cleanupTestData
} = {}) {
  console.log('\n--- 🚀 Running Tier 1: Feature Coverage Test Suite ---');

  const testSuffix = Date.now();
  const pilotUsername = `spec_e2e_t1_${testSuffix}`;
  const pilotEmail = `spec_e2e_t1_${testSuffix}@universe.ai`;
  const pilotPassword = 'ValidPassword123!';

  const state = {
    authToken: null,
    userId: null,
    testCharacterId: null,
    testSessionId: null,
    testPersonaId: null
  };
  const { assert, test, summary } = createTierHarness(state);

  try {
    // --- Category 1: System & Proxy Telemetry ---
    await test('T1-F01/F02: System Health and Database Telemetry', async () => {
      const res = await request('/api/health');
      assert(res.ok && res.status === 200, `Health check failed with status ${res.status}`);
      assert(res.data.status === 'healthy' || res.data.status === 'ok', 'Status should be healthy');
      assert(res.data.database, 'Should report database engine');
    });

    await test('T1-F03: Telemetry Ping Endpoint', async () => {
      const res = await request('/api/system/ping');
      assert(res.ok && res.status === 200, 'Ping endpoint must return 200');
      assert(res.data.status === 'ok', 'Status must be ok');
      assert(res.data.version, 'Must return API version');
    });

    // --- Category 2: Authentication & Account Lifecycle ---
    await test('T1-F06: User Registration & Starter Persona Provisioning', async () => {
      const res = await request('/api/auth/register', {
        method: 'POST',
        body: {
          username: pilotUsername,
          email: pilotEmail,
          password: pilotPassword,
          displayName: 'Tier 1 Pilot'
        }
      });

      assert(res.status === 201, `Registration should return 201, got ${res.status}`);
      assert(res.data.token, 'Should return authentication token');
      assert(res.data.user && res.data.user.username.toLowerCase() === pilotUsername.toLowerCase(), 'User profile should match');
      state.authToken = res.data.token;
      state.userId = res.data.user.id;
    });

    await test('T1-F07: User Sign-In with Valid Credentials', async () => {
      const res = await request('/api/auth/login', {
        method: 'POST',
        body: {
          username: pilotUsername,
          password: pilotPassword
        }
      });

      assert(res.status === 200, `Login should return 200, got ${res.status}`);
      assert(res.data.token, 'Login must issue JWT token');
    }, { requires: ['userId'] });

    await test('T1-F05: Session Hydration via /api/auth/me', async () => {
      const res = await request('/api/auth/me', { token: state.authToken });
      assert(res.status === 200, `Hydration should return 200, got ${res.status}`);
      assert(res.data.authenticated === true, 'Authenticated flag must be true');
      assert(res.data.user && res.data.user.id === state.userId, 'Hydrated user must match pilot ID');
    }, { requires: ['authToken', 'userId'] });

    await test('T1-F11: Profile Management & Display Name Update', async () => {
      const res = await request('/api/auth/profile', {
        method: 'PUT',
        token: state.authToken,
        body: {
          displayName: 'Commander Vanguard'
        }
      });

      assert(res.status === 200, `Profile update should return 200, got ${res.status}`);
      assert(res.data.user.displayName === 'Commander Vanguard', 'Display name should update');
    }, { requires: ['authToken'] });

    await test('T1-F12: Base64 Avatar Upload', async () => {
      const samplePngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const res = await request('/api/auth/upload-avatar', {
        method: 'POST',
        token: state.authToken,
        body: { image: samplePngBase64 }
      });

      assert(res.status === 200, `Avatar upload should return 200, got ${res.status}`);
      assert(res.data.url && res.data.url.startsWith('/assets/avatars/'), 'Should return avatar URL path');
    }, { requires: ['authToken'] });

    // --- Category 3: Password Reset 3-Step Flow ---
    await test('T1-F08: Password Reset OTP Request', async () => {
      const res = await request('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: pilotEmail }
      });

      assert(res.status === 200, `Forgot password should return 200, got ${res.status}`);
      assert(res.data.success === true, 'Success flag should be true');
      assert(res.data.previewCode, 'Dev mode should return preview OTP code');
    }, { requires: ['userId'] });

    // --- Category 4: Roleplay Personas ---
    await test('T1-F13: Roleplay Persona Creation', async () => {
      const res = await request('/api/personas', {
        method: 'POST',
        token: state.authToken,
        body: {
          name: 'Cyber Ninja',
          description: 'Silent operative of the neon district',
          isDefault: false
        }
      });

      assert(res.status === 201, `Persona creation should return 201, got ${res.status}`);
      assert(res.data.name === 'Cyber Ninja', 'Persona name should match');
      state.testPersonaId = res.data.id;
    }, { requires: ['authToken'] });

    await test('T1-F14: Default Persona Assignment', async () => {
      const res = await request(`/api/personas/${state.testPersonaId}`, {
        method: 'PUT',
        token: state.authToken,
        body: { isDefault: true }
      });

      assert(res.status === 200, `Setting default persona should return 200, got ${res.status}`);
      assert(res.data.isDefault === true || res.data.isDefault === 1, 'isDefault should be true');
    }, { requires: ['authToken', 'testPersonaId'] });

    // --- Category 5: Character Discovery & Studio ---
    await test('T1-F15/F16: Character Catalog Listing & Sorting', async () => {
      const res = await request('/api/characters?sort=popular');
      assert(res.status === 200, `Catalog listing should return 200, got ${res.status}`);
      assert(Array.isArray(res.data), 'Catalog should return array');
      assert(res.data.length > 0, 'Catalog should contain seeded characters');
    });

    await test('T1-F18: Character Studio Creation', async () => {
      const res = await request('/api/character', {
        method: 'POST',
        token: state.authToken,
        body: {
          name: 'E2E Test Vanguard',
          tagline: 'Guardian of the synthetic frontier',
          personality: 'Stoic, analytical, hyper-vigilant',
          greeting: '*Vanguard steps out of the shadows, scanning your signature.* State your business.',
          categories: ['Action', 'Roleplay'],
          initialAffinity: 10
        }
      });

      assert(res.status === 201, `Character creation should return 201, got ${res.status}`);
      assert(res.data.id, 'Should return created character ID');
      state.testCharacterId = res.data.id;
    }, { requires: ['authToken'] });

    await test('T1-F17: Character Like Toggle', async () => {
      const res = await request(`/api/character/${state.testCharacterId}/like`, {
        method: 'POST',
        token: state.authToken
      });

      assert(res.status === 200, `Like toggle should return 200, got ${res.status}`);
      assert(res.data.isLiked === true, 'Character should be liked');
      assert(res.data.likes >= 1, 'Like count should increment');
    }, { requires: ['authToken', 'testCharacterId'] });

    // --- Category 6: Real-Time Chat & Demeanor Engine ---
    await test('T1-F22: Chat Session Initialization with Greeting', async () => {
      const res = await request('/api/chats', {
        method: 'POST',
        token: state.authToken,
        body: { characterId: state.testCharacterId }
      });

      assert(res.status === 201, `Chat session creation should return 201, got ${res.status}`);
      assert(res.data.id, 'Should return session ID');
      assert(res.data.messages && res.data.messages.length >= 1, 'Should seed opening greeting');
      state.testSessionId = res.data.id;
    }, { requires: ['authToken', 'testCharacterId'] });

    await test('T1-F23: Server-Sent Events (SSE) Token Streaming Turn', async () => {
      const sseResult = await stream(
        '/api/chat?stream=true',
        {
          charId: state.testCharacterId,
          sessionId: state.testSessionId,
          message: 'Report your status and current protocol.'
        },
        state.authToken
      );

      assert(sseResult.ok, `SSE stream should return ok, got status ${sseResult.status}`);
      assert(sseResult.tokens.length > 0, 'SSE stream should deliver incremental tokens');
      assert(sseResult.donePayload && sseResult.donePayload.done === true, 'Stream must emit done payload');
      assert(sseResult.donePayload.relationship, 'Done payload must include relationship metrics');
    }, { requires: ['authToken', 'testCharacterId', 'testSessionId'] });

    await test('T1-F25: Relationship Director Override', async () => {
      const res = await request(`/api/chats/${state.testSessionId}/relationship`, {
        method: 'PUT',
        token: state.authToken,
        body: {
          affinity: 65,
          trust: 50,
          strain: 0,
          relationshipStage: 'Crush / Infatuated',
          relationshipMood: 'Warm'
        }
      });

      assert(res.status === 200, `Director override should return 200, got ${res.status}`);
      assert(res.data.relationship.affinity === 65, 'Affinity should be 65');
      assert(res.data.relationship.relationshipStage === 'Crush / Infatuated', 'Stage should be Crush');
    }, { requires: ['authToken', 'testSessionId'] });

    await test('T1-F29: Character Memory Notebook Storage', async () => {
      const res = await request('/api/memories', {
        method: 'POST',
        token: state.authToken,
        body: {
          characterId: state.testCharacterId,
          content: 'Pilot provided the encryption bypass codes during the perimeter breach.'
        }
      });

      assert(res.status === 201, `Adding memory should return 201, got ${res.status}`);
      assert(res.data.id, 'Should return created memory ID');
    }, { requires: ['authToken', 'testCharacterId'] });

    // --- Teardown & Cleanup ---
    await test('T1-F18/F22: Cascaded Character & Session Deletion', async () => {
      const delRes = await request(`/api/character/${state.testCharacterId}`, {
        method: 'DELETE',
        token: state.authToken
      });

      assert(delRes.status === 200, `Character deletion should return 200, got ${delRes.status}`);
    }, { requires: ['authToken', 'testCharacterId'] });
  } finally {
    await cleanup([pilotUsername], [pilotEmail]);
  }

  const result = summary();
  console.log(`\nTier 1 Summary: ${result.passed} passed, ${result.failed} failed${result.skipped ? `, ${result.skipped} skipped` : ''}\n`);
  return result;
}
