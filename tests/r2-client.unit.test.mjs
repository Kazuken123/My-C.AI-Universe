import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { R2StorageService } from '../backend/core/r2-client.js';

const VALID_SHA256 = 'a'.repeat(64);

function createAsyncBody(chunks) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        yield chunk;
      }
    }
  };
}

function createFakeS3(handler) {
  const sent = [];
  return {
    sent,
    async send(command) {
      sent.push(command);
      if (handler) return handler(command);
      return {};
    }
  };
}

describe('R2StorageService', () => {
  it('uploadAvatar, getAvatar, and deleteAvatar delegate with avatars/ keys and public URLs', async () => {
    const s3 = createFakeS3(async (cmd) => {
      if (cmd instanceof GetObjectCommand) {
        return {
          Body: createAsyncBody([Buffer.from('PNG'), 'DATA']),
          ContentType: 'image/webp'
        };
      }
      return {};
    });

    const service = new R2StorageService(
      { R2_BUCKET_NAME: 'test-bucket', R2_PUBLIC_URL: 'https://cdn.example.com///' },
      s3
    );

    const upload = await service.uploadAvatar({
      filename: 'kana.webp',
      buffer: Buffer.from('img'),
      mimeType: 'image/webp'
    });
    assert.deepEqual(upload, {
      success: true,
      publicUrl: 'https://cdn.example.com/avatars/kana.webp'
    });
    assert.ok(s3.sent[0] instanceof PutObjectCommand);
    assert.equal(s3.sent[0].input.Bucket, 'test-bucket');
    assert.equal(s3.sent[0].input.Key, 'avatars/kana.webp');

    const fetched = await service.getAvatar('kana.webp');
    assert.equal(fetched.mimeType, 'image/webp');
    assert.equal(fetched.buffer.toString('utf8'), 'PNGDATA');

    const deleted = await service.deleteAvatar('kana.webp');
    assert.equal(deleted, true);
    assert.ok(s3.sent[2] instanceof DeleteObjectCommand);
    assert.equal(s3.sent[2].input.Key, 'avatars/kana.webp');

    // Path traversal blocked before hitting S3
    const badUpload = await service.uploadAvatar({
      filename: '../secret.png',
      buffer: Buffer.from('x'),
      mimeType: 'image/png'
    });
    assert.equal(badUpload.success, false);
    assert.equal(await service.getAvatar('../secret.png'), null);
    assert.equal(await service.deleteAvatar('../secret.png'), false);
    assert.equal(s3.sent.length, 3);
  });

  it('uses /assets/<key> fallback URL when R2_PUBLIC_URL is unset and defaults avatar mimeType to image/png', async () => {
    const s3 = createFakeS3(async (cmd) => {
      if (cmd instanceof GetObjectCommand) {
        return { Body: createAsyncBody([Buffer.from('raw')]) };
      }
      return {};
    });
    const service = new R2StorageService({ R2_BUCKET_NAME: 'b1', R2_PUBLIC_URL: '' }, s3);

    const up = await service.uploadAvatar({ filename: 'a.png', buffer: Buffer.from('raw') });
    assert.equal(up.publicUrl, '/assets/avatars/a.png');

    const got = await service.getAvatar('a.png');
    assert.equal(got.mimeType, 'image/png');
  });

  it('getCachedVoiceAudio and putCachedVoiceAudio validate sha256Hex, handle hits/misses, and catch errors', async () => {
    const s3 = createFakeS3(async (cmd) => {
      if (cmd instanceof GetObjectCommand) {
        if (cmd.input.Key.includes('b'.repeat(64))) {
          const err = new Error('Missing');
          err.name = 'NoSuchKey';
          throw err;
        }
        return { Body: createAsyncBody([Buffer.from('ID3'), Buffer.from('mp3')]), ContentType: 'audio/mpeg' };
      }
      return {};
    });
    const service = new R2StorageService({ R2_BUCKET_NAME: 'voice-bucket' }, s3);

    // Invalid sha256 or non-Buffer rejected
    assert.equal(await service.getCachedVoiceAudio('not-a-sha'), null);
    assert.equal(await service.putCachedVoiceAudio('not-a-sha', Buffer.from('x')), false);
    assert.equal(await service.putCachedVoiceAudio(VALID_SHA256, 'not-a-buffer'), false);
    assert.equal(s3.sent.length, 0);

    // Put valid cached voice audio
    assert.equal(await service.putCachedVoiceAudio(VALID_SHA256, Buffer.from('mp3data')), true);
    assert.equal(s3.sent[0].input.Key, `voices/cache/${VALID_SHA256}.mp3`);
    assert.equal(s3.sent[0].input.ContentType, 'audio/mpeg');

    // Get hit
    const hit = await service.getCachedVoiceAudio(VALID_SHA256);
    assert.equal(hit.mimeType, 'audio/mpeg');
    assert.equal(hit.buffer.toString('utf8'), 'ID3mp3');

    // Get NoSuchKey miss -> null
    assert.equal(await service.getCachedVoiceAudio('b'.repeat(64)), null);

    // S3 error during put -> false
    const failingS3 = createFakeS3(async () => { throw new Error('S3 down'); });
    const failingService = new R2StorageService({ R2_BUCKET_NAME: 'voice-bucket' }, failingS3);
    assert.equal(await failingService.putCachedVoiceAudio(VALID_SHA256, Buffer.from('x')), false);
    assert.equal(await failingService.getCachedVoiceAudio(VALID_SHA256), null);
  });

  it('uploadCustomVoiceSample enforces literal dot before extension and accepts valid audio filenames', async () => {
    const s3 = createFakeS3();
    const service = new R2StorageService({ R2_BUCKET_NAME: 'voice-bucket' }, s3);
    const sampleBuf = Buffer.from('RIFF....WAVE');

    // Regression check: unescaped dot previously matched 'Xwav'
    const invalidNames = [
      'voice_1_0123456789abcdefXwav',
      'voice_1_0123456789abcdef/mp3',
      'voice_1_0123456789abcdef.exe',
      'voice_1_short.wav',
      '../voice_1_0123456789abcdef.wav',
      null
    ];
    for (const filename of invalidNames) {
      const res = await service.uploadCustomVoiceSample({ filename, buffer: sampleBuf, mimeType: 'audio/wav' });
      assert.equal(res.success, false, `Expected rejection for ${String(filename)}`);
    }
    assert.equal(s3.sent.length, 0);

    // Non-buffer rejected
    const badBuf = await service.uploadCustomVoiceSample({
      filename: 'voice_1_0123456789abcdef.wav',
      buffer: 'raw-string',
      mimeType: 'audio/wav'
    });
    assert.equal(badBuf.success, false);

    // Valid extensions accepted
    for (const ext of ['wav', 'mp3', 'ogg', 'webm']) {
      const filename = `voice_42_0123456789abcdef.${ext}`;
      const res = await service.uploadCustomVoiceSample({
        filename,
        buffer: sampleBuf,
        mimeType: `audio/${ext}`
      });
      assert.deepEqual(res, { success: true });
    }
    assert.equal(s3.sent.length, 4);
    assert.equal(s3.sent[0].input.Key, 'voices/custom/voice_42_0123456789abcdef.wav');
    assert.equal(s3.sent[3].input.Key, 'voices/custom/voice_42_0123456789abcdef.webm');

    // S3 failure returns { success: false, error }
    const errService = new R2StorageService(
      { R2_BUCKET_NAME: 'voice-bucket' },
      createFakeS3(async () => { throw new Error('R2 timeout'); })
    );
    const errRes = await errService.uploadCustomVoiceSample({
      filename: 'voice_1_0123456789abcdef.wav',
      buffer: sampleBuf
    });
    assert.deepEqual(errRes, { success: false, error: 'R2 timeout' });

    // Unconfigured client returns error without throwing
    const unconfigured = new R2StorageService({}, null);
    const noClientRes = await unconfigured.uploadCustomVoiceSample({
      filename: 'voice_1_0123456789abcdef.wav',
      buffer: sampleBuf
    });
    assert.equal(noClientRes.success, false);
    assert.match(noClientRes.error, /not configured/i);
  });
});
