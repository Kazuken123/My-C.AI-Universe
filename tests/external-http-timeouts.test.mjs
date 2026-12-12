import test from 'node:test';
import assert from 'node:assert/strict';

import { R2StorageService } from '../backend/core/r2-client.js';
import { EmailService } from '../backend/services/email.service.js';

function createAbortAwareStallingClient(recordedCalls) {
  return {
    send: (command, options) => {
      recordedCalls.push({ command: command.constructor?.name, options });
      return new Promise((_resolve, reject) => {
        const signal = options?.abortSignal;
        if (signal?.aborted) {
          reject(signal.reason || new DOMException('Aborted', 'TimeoutError'));
          return;
        }
        const pendingSocket = setTimeout(() => {}, 10000);
        signal?.addEventListener('abort', () => {
          clearTimeout(pendingSocket);
          reject(signal.reason || new DOMException('Timed out', 'TimeoutError'));
        }, { once: true });
      });
    }
  };
}

test('R2StorageService passes per-call abortSignal and falls back gracefully on stalled requests', async () => {
  const calls = [];
  const stallingClient = createAbortAwareStallingClient(calls);
  const r2 = new R2StorageService(
    {
      R2_ACCOUNT_ID: 'acc',
      R2_ACCESS_KEY_ID: 'key',
      R2_SECRET_ACCESS_KEY: 'sec',
      R2_BUCKET_NAME: 'bucket'
    },
    stallingClient,
    { timeoutMs: 35 }
  );

  const sha = 'a'.repeat(64);
  const putRes = await r2.putObject({ key: 'avatars/test.png', buffer: Buffer.from('x'), mimeType: 'image/png' });
  const getRes = await r2.getObject('avatars/test.png');
  const delRes = await r2.deleteObject('avatars/test.png');
  const getVoiceRes = await r2.getCachedVoiceAudio(sha);
  const putVoiceRes = await r2.putCachedVoiceAudio(sha, Buffer.from('mp3'));
  const customVoiceRes = await r2.uploadCustomVoiceSample({
    filename: 'voice_1_0123456789abcdef.wav',
    buffer: Buffer.from('wav'),
    mimeType: 'audio/wav'
  });

  assert.equal(putRes.success, false);
  assert.equal(getRes, null);
  assert.equal(delRes, false);
  assert.equal(getVoiceRes, null);
  assert.equal(putVoiceRes, false);
  assert.equal(customVoiceRes.success, false);

  assert.equal(calls.length, 6);
  for (const call of calls) {
    assert.ok(call.options?.abortSignal instanceof AbortSignal, `${call.command} should receive an AbortSignal`);
    assert.equal(call.options.abortSignal.aborted, true, `${call.command} AbortSignal should have timed out`);
  }
});

test('R2StorageService aborts stalled getObject body iteration when timeout fires', async () => {
  const slowBodyClient = {
    send: async (_command, options) => ({
      ContentType: 'image/png',
      Body: (async function* () {
        yield Buffer.from('part-1');
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (options?.abortSignal?.aborted) {
          throw options.abortSignal.reason || new DOMException('Timed out', 'TimeoutError');
        }
        yield Buffer.from('part-2');
      })()
    })
  };

  const r2 = new R2StorageService(
    {
      R2_ACCOUNT_ID: 'acc',
      R2_ACCESS_KEY_ID: 'key',
      R2_SECRET_ACCESS_KEY: 'sec',
      R2_BUCKET_NAME: 'bucket'
    },
    slowBodyClient,
    { timeoutMs: 25 }
  );

  const res = await r2.getObject('avatars/slow.png');
  assert.equal(res, null);
});

test('EmailService configures connectionTimeout, greetingTimeout, and socketTimeout for Gmail and SMTP transports', () => {
  const envKeys = ['GMAIL_USER', 'GMAIL_APP_PASS', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'];
  const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));

  try {
    // Gmail transport
    for (const k of envKeys) delete process.env[k];
    process.env.GMAIL_USER = 'sender@gmail.com';
    process.env.GMAIL_APP_PASS = 'app-pass';

    const gmailService = new EmailService();
    assert.ok(gmailService.transporter, 'Gmail transporter should be initialized');
    assert.equal(gmailService.transporter.options.connectionTimeout, 10000);
    assert.equal(gmailService.transporter.options.greetingTimeout, 10000);
    assert.equal(gmailService.transporter.options.socketTimeout, 15000);

    // Custom SMTP transport
    for (const k of envKeys) delete process.env[k];
    process.env.SMTP_HOST = 'smtp.example.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = 'smtp-user';
    process.env.SMTP_PASS = 'smtp-pass';

    const smtpService = new EmailService();
    assert.ok(smtpService.transporter, 'SMTP transporter should be initialized');
    assert.equal(smtpService.transporter.options.connectionTimeout, 10000);
    assert.equal(smtpService.transporter.options.greetingTimeout, 10000);
    assert.equal(smtpService.transporter.options.socketTimeout, 15000);
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
