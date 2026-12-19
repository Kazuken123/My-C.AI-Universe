import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAdmin } from '../middlewares/auth.js';
import {
  listResponseLabs,
  createResponseLab,
  getResponseLab,
  deleteResponseLab,
  exportResponseLab,
  createResponseLabTrial,
  getResponseLabTrial,
  startResponseLabBatch,
  submitResponseLabFeedback,
  branchResponseLabTrial
} from '../controllers/response-lab.controller.js';

const router = express.Router();
const testRateScale = process.env.NODE_ENV === 'test'
  ? Math.max(1, Math.min(100, Number(process.env.TEST_RATE_LIMIT_MULTIPLIER) || 1))
  : 1;
const responseLabRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120 * testRateScale,
  standardHeaders: false,
  legacyHeaders: false,
  message: {
    error: {
      message: 'API rate limit exceeded. Please wait a moment before sending more requests.',
      code: 429
    }
  }
});

router.use('/response-lab', responseLabRateLimiter, requireAdmin);
router.get('/response-lab', listResponseLabs);
router.post('/response-lab', createResponseLab);
router.get('/response-lab/labs/:id', getResponseLab);
router.delete('/response-lab/labs/:id', deleteResponseLab);
router.get('/response-lab/labs/:id/export', exportResponseLab);
router.post('/response-lab/labs/:id/trials', createResponseLabTrial);
router.get('/response-lab/trials/:id', getResponseLabTrial);
router.post('/response-lab/trials/:id/batches', startResponseLabBatch);
router.put('/response-lab/trials/:id/batches/:batchId/feedback', submitResponseLabFeedback);
router.post('/response-lab/trials/:id/branch', branchResponseLabTrial);

export default router;
