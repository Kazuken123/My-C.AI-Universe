import express from 'express';
import crypto from 'node:crypto';
import { adminController } from '../controllers/admin.controller.js';
import { requireAdmin } from '../middlewares/auth.js';
import { config } from '../config/index.js';

function extractWebhookSecret(req) {
  const headerSecret = req.headers['x-glm-webhook-secret'];
  if (typeof headerSecret === 'string' && headerSecret.trim()) {
    return headerSecret.trim();
  }
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return '';
}

export function verifyGlmWebhookSecret(req, res, next) {
  const expected = String(process.env.GLM_WEBHOOK_SECRET || config.GLM_WEBHOOK_SECRET || '').trim();
  if (!expected) {
    return res.status(503).json({
      error: {
        message: 'GLM webhook secret is not configured on the server.',
        code: 503
      }
    });
  }

  const provided = extractWebhookSecret(req);
  if (!provided) {
    return res.status(401).json({
      error: {
        message: 'Invalid or missing GLM webhook secret.',
        code: 401
      }
    });
  }

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  const match = expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);

  if (!match) {
    return res.status(401).json({
      error: {
        message: 'Invalid or missing GLM webhook secret.',
        code: 401
      }
    });
  }

  return next();
}

const router = express.Router();

// Colab GLM integration webhooks (authenticated via timing-safe shared secret)
router.post('/integrations/colab-glm/register', verifyGlmWebhookSecret, adminController.registerColabGlmWebhook);
router.post('/integrations/colab-glm/unregister', verifyGlmWebhookSecret, adminController.unregisterColabGlmWebhook);

// All administrative routes require authenticated admin role
router.use('/admin', requireAdmin, adminController.requireActor);

router.get('/admin/operations', adminController.getOperations);
router.post('/admin/probes', adminController.probeServices);
router.get('/admin/logs', adminController.getLogs);
router.delete('/admin/logs', adminController.clearLogs);
router.get('/admin/stories', adminController.getStories);
router.put('/admin/stories/:id/visibility', adminController.updateStoryVisibility);
router.delete('/admin/stories/:id', adminController.deleteStory);
router.get('/admin/memories/quarantined', adminController.getQuarantinedMemories);
router.put('/admin/memories/:id/visibility', adminController.updateMemoryVisibility);
router.delete('/admin/memories/:id', adminController.deleteMemory);
router.delete('/admin/runtime-settings/:key', adminController.deleteRuntimeSetting);
router.post('/admin/maintenance/purge-resets', adminController.purgeResets);
router.post('/admin/maintenance/expire-lab-trials', adminController.expireTrials);

router.get('/admin/overview', adminController.getOverview);
router.get('/admin/users', adminController.getUsers);
router.put('/admin/users/:id/role', adminController.updateUserRole);
router.delete('/admin/users/:id', adminController.deleteUser);

router.get('/admin/characters', adminController.getCharacters);
router.delete('/admin/characters/:id', adminController.deleteCharacter);

router.get('/admin/rate-limits', adminController.getRateLimitStatus);
router.post('/admin/rate-limits/unblock', adminController.unblockClient);

router.get('/admin/glm-endpoint', adminController.getGlmEndpoint);
router.put('/admin/glm-endpoint', adminController.updateGlmEndpoint);
router.delete('/admin/glm-endpoint', adminController.deleteGlmEndpoint);

export default router;
