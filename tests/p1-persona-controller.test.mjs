import assert from 'node:assert/strict';
import test from 'node:test';
import { PersonaController } from '../backend/controllers/persona.controller.js';
import { UserPersona } from '../backend/models/UserPersona.js';

function fixture() {
  const persona = new UserPersona({ id: 'persona-1', userId: 'owner', name: 'Original', avatar: 'OR' });
  const saves = [];
  const controller = new PersonaController({
    findById: async () => persona,
    findAll: async () => [],
    save: async (...args) => { saves.push(args); },
  });
  async function request(method, body, user = { id: 'owner' }) {
    const response = {
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.payload = payload; return this; },
    };
    return controller[method]({ user, params: { id: persona.id }, body }, response);
  }
  return { persona, saves, request };
}

test('updatePersona validates all supplied fields and rejects a missing body without saving', async () => {
  const { persona, saves, request } = fixture();
  const cases = [
    [undefined, null],
    [{}, null],
    [{ name: '' }, 'name'],
    [{ name: '   ' }, 'name'],
    [{ name: 42 }, 'name'],
    [{ name: 'a'.repeat(101) }, 'name'],
    [{ name: 'Changed', description: 'a'.repeat(2001) }, 'description'],
    [{ description: null }, 'description'],
    [{ avatar: false }, 'avatar'],
    [{ avatar: 'a'.repeat(100001) }, 'avatar'],
    [{ isDefault: 'false' }, 'isDefault'],
    [{ isDefault: 1 }, 'isDefault'],
  ];
  for (const [body, field] of cases) {
    const { statusCode, payload } = await request('updatePersona', body);
    assert.equal(statusCode, 400);
    assert.equal(payload.error.field, field);
  }
  assert.equal(persona.name, 'Original');
  assert.deepEqual(saves, []);
});

test('updatePersona enforces ownership and saves valid updates under the original owner', async () => {
  const { persona, saves, request } = fixture();
  const denied = await request('updatePersona', { name: 'Intruder' }, { id: 'other' });
  assert.equal(denied.statusCode, 403);
  assert.equal(persona.name, 'Original');
  assert.deepEqual(saves, []);
  const accepted = await request('updatePersona', { name: ' Updated ', avatar: ' UP ', description: ' Backstory ', isDefault: true });
  assert.equal(accepted.statusCode, 200);
  assert.equal(accepted.payload.name, 'Updated');
  assert.equal(accepted.payload.avatar, 'UP');
  assert.equal(accepted.payload.description, 'Backstory');
  assert.equal(accepted.payload.isDefault, true);
  assert.deepEqual(saves, [[persona, 'owner']]);
  const defaultOnly = await request('updatePersona', { isDefault: true });
  assert.equal(defaultOnly.statusCode, 200);
});

test('createPersona rejects malformed optional fields and preserves the first-persona default', async () => {
  const { saves, request } = fixture();
  for (const [field, value] of [['description', 42], ['avatar', {}], ['avatar', 'a'.repeat(100001)], ['isDefault', 'false']]) {
    const response = await request('createPersona', { name: 'Valid', [field]: value });
    assert.equal(response.statusCode, 400);
    assert.equal(response.payload.error.field, field);
  }
  assert.deepEqual(saves, []);
  const created = await request('createPersona', { name: ' First ' });
  assert.equal(created.statusCode, 201);
  assert.equal(created.payload.name, 'First');
  assert.equal(created.payload.isDefault, true);
  assert.equal(saves[0][1], 'owner');
});
