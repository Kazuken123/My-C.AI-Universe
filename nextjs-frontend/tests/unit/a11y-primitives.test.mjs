import test from 'node:test';
import assert from 'node:assert/strict';

test('getNextTabIndex handles ArrowRight, ArrowLeft, Home, End, and wrap-around', async () => {
  const { getNextTabIndex } = await import('../../lib/tabs-navigation.ts');

  assert.equal(getNextTabIndex(0, 3, 'ArrowRight'), 1);
  assert.equal(getNextTabIndex(2, 3, 'ArrowRight'), 0);
  assert.equal(getNextTabIndex(0, 3, 'ArrowLeft'), 2);
  assert.equal(getNextTabIndex(1, 3, 'ArrowLeft'), 0);
  assert.equal(getNextTabIndex(2, 3, 'Home'), 0);
  assert.equal(getNextTabIndex(0, 3, 'End'), 2);
  assert.equal(getNextTabIndex(1, 3, 'Enter'), null);
  assert.equal(getNextTabIndex(0, 0, 'ArrowRight'), null);
  assert.equal(getNextTabIndex(-1, 2, 'ArrowRight'), 1);
});

test('getNextOptionIndex handles ArrowDown, ArrowUp, and wrap-around for listbox options', async () => {
  const { getNextOptionIndex } = await import('../../lib/tabs-navigation.ts');

  assert.equal(getNextOptionIndex(0, 4, 'ArrowDown'), 1);
  assert.equal(getNextOptionIndex(3, 4, 'ArrowDown'), 0);
  assert.equal(getNextOptionIndex(0, 4, 'ArrowUp'), 3);
  assert.equal(getNextOptionIndex(2, 4, 'ArrowUp'), 1);
  assert.equal(getNextOptionIndex(0, 4, 'ArrowRight'), null);
  assert.equal(getNextOptionIndex(0, 0, 'ArrowDown'), null);
});
