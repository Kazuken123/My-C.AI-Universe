import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '../..');

function readFrontendFile(relPath) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf8');
}

test('form-a11y: getFieldErrorId and getFormErrorId produce stable IDs', async () => {
  const { getFieldErrorId, getFormErrorId } = await import('../../lib/form-a11y.ts');
  assert.equal(getFieldErrorId('displayName'), 'displayName-error');
  assert.equal(getFormErrorId('login-form'), 'login-form-error');
});

test('form-a11y: getFieldA11yProps sets aria-invalid and links errorId only when invalid', async () => {
  const { getFieldA11yProps } = await import('../../lib/form-a11y.ts');

  assert.deepEqual(
    getFieldA11yProps({ invalid: false, errorId: 'login-form-error' }),
    {}
  );

  assert.deepEqual(
    getFieldA11yProps({ invalid: true, errorId: 'login-form-error' }),
    {
      'aria-invalid': true,
      'aria-describedby': 'login-form-error',
    }
  );

  assert.deepEqual(
    getFieldA11yProps({
      invalid: false,
      errorId: 'email-error',
      describedBy: ['email-hint', null, undefined, false, ''],
    }),
    {
      'aria-describedby': 'email-hint',
    }
  );

  assert.deepEqual(
    getFieldA11yProps({
      invalid: true,
      errorId: 'email-error',
      describedBy: ['email-hint', 'email-error', 'email-hint'],
    }),
    {
      'aria-invalid': true,
      'aria-describedby': 'email-hint email-error',
    }
  );
});

test('LiveAnnouncerProvider mounts in root layout with permanent sr-only polite and assertive regions', () => {
  const layoutSource = readFrontendFile('app/layout.tsx');
  assert.match(layoutSource, /import\s+\{\s*LiveAnnouncerProvider\s*\}\s+from\s+'@\/context\/live-announcer-context'/);
  assert.match(layoutSource, /<LiveAnnouncerProvider>[\s\S]*<\/LiveAnnouncerProvider>/);

  const announcerSource = readFrontendFile('context/live-announcer-context.tsx');
  assert.match(announcerSource, /role="status"[\s\S]*aria-live="polite"[\s\S]*aria-atomic="true"[\s\S]*className="sr-only"/);
  assert.match(announcerSource, /role="alert"[\s\S]*aria-live="assertive"[\s\S]*aria-atomic="true"[\s\S]*className="sr-only"/);
  assert.match(announcerSource, /requestAnimationFrame/);
  assert.match(announcerSource, /setPoliteMessage\(''\)/);
  assert.match(announcerSource, /setAssertiveMessage\(''\)/);
});

test('ChatMessages and StoryChatView announce streaming milestones, take switches, and copy without aria-live on streaming bubble', () => {
  const transcriptSource = readFrontendFile('components/chat/chat-transcript.tsx');
  assert.match(transcriptSource, /useLiveAnnouncer/);
  assert.match(transcriptSource, /announce\(`\$\{modelName\} is replying\.\.\.`,\s*'polite'\)/);
  assert.match(transcriptSource, /announce\('Message copied to clipboard',\s*'polite'\)/);
  assert.match(transcriptSource, /announce\(`Take \$\{nextIndex \+ 1\} of \$\{totalVariants\}`,\s*'polite'\)/);
  assert.doesNotMatch(transcriptSource, /aria-live=/);

  const itemSource = readFrontendFile('components/chat/chat-message-item.tsx');
  assert.match(itemSource, /aria-label="Copy message"/);
  assert.doesNotMatch(itemSource, /aria-live=/);

  const chatMessagesSource = readFrontendFile('components/chat/chat-messages.tsx');
  assert.match(chatMessagesSource, /<ChatTranscript\b/);
  assert.doesNotMatch(chatMessagesSource, /aria-live=/);

  const storyChatSource = readFrontendFile('components/story/story-chat-view.tsx');
  assert.match(storyChatSource, /<ChatTranscript\b/);
  assert.doesNotMatch(storyChatSource, /aria-live=/);
});

test('StatusBanner maps error to role=alert and non-error to role=status aria-live=polite and is adopted across all target views', () => {
  const bannerSource = readFrontendFile('components/ui/status-banner.tsx');
  assert.match(bannerSource, /role=\{isError \? 'alert' : 'status'\}/);
  assert.match(bannerSource, /aria-live=\{isError \? undefined : 'polite'\}/);

  const statusBannerConsumers = [
    'components/profile/profile-editor.tsx',
    'components/personas/persona-form.tsx',
    'components/characters/character-studio.tsx',
    'components/profile/avatar-uploader.tsx',
    'components/chat/chat-view.tsx',
    'components/response-lab/response-lab-view.tsx',
    'components/auth/login-form.tsx',
    'components/auth/register-form.tsx',
    'components/auth/reset-password-flow.tsx',
  ];

  for (const relPath of statusBannerConsumers) {
    const src = readFrontendFile(relPath);
    assert.match(src, /import\s+\{\s*StatusBanner\s*\}\s+from\s+'@\/components\/ui\/status-banner'/, `${relPath} should import StatusBanner`);
    assert.match(src, /<StatusBanner\b/, `${relPath} should render StatusBanner`);
  }

  const responseLabSource = readFrontendFile('components/response-lab/response-lab-view.tsx');
  assert.match(responseLabSource, /<span id="saveStatus" className="hint" role="status" aria-live="polite">/);
});

test('getFieldA11yProps is applied to invalid inputs across all target forms', () => {
  const formConsumers = [
    'components/profile/profile-editor.tsx',
    'components/auth/login-form.tsx',
    'components/auth/register-form.tsx',
    'components/auth/reset-password-flow.tsx',
    'components/personas/persona-form.tsx',
    'components/characters/character-studio.tsx',
  ];

  for (const relPath of formConsumers) {
    const src = readFrontendFile(relPath);
    assert.match(src, /from\s+'@\/lib\/form-a11y'/, `${relPath} should import from @/lib/form-a11y`);
    assert.match(src, /getFieldA11yProps\(/, `${relPath} should apply getFieldA11yProps`);
  }
});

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
