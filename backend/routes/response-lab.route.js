import express from 'express';
import { requireAuth } from '../middlewares/auth.js';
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

router.use('/response-lab', requireAuth);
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
