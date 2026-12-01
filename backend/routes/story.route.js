import express from 'express';
import {
  getStories,
  getStory,
  createStory,
  updateStory,
  deleteStory,
  toggleLikeStory,
  discoverWikiUniverse,
  compileWikiUniverse,
  applyCanonOverrides,
  assistOriginalStory,
  createStorySession
} from '../controllers/story.controller.js';
import { optionalAuth, requireAuth } from '../middlewares/auth.js';
import { sensitiveEndpointLimiter } from '../middlewares/security.js';

const router = express.Router();

// Static & AI/Wiki pipeline routes MUST precede /stories/:id in Express 5
router.get('/stories', optionalAuth, getStories);
router.post('/stories/wiki/discover', requireAuth, sensitiveEndpointLimiter.middleware(), discoverWikiUniverse);
router.post('/stories/wiki/compile', requireAuth, sensitiveEndpointLimiter.middleware(), compileWikiUniverse);
router.post('/stories/wiki/apply-overrides', requireAuth, sensitiveEndpointLimiter.middleware(), applyCanonOverrides);
router.post('/stories/assist', requireAuth, sensitiveEndpointLimiter.middleware(), assistOriginalStory);

router.post('/stories', requireAuth, createStory);
router.get('/stories/:id', optionalAuth, getStory);
router.put('/stories/:id', requireAuth, updateStory);
router.delete('/stories/:id', requireAuth, deleteStory);
router.post('/stories/:id/like', requireAuth, toggleLikeStory);
router.post('/stories/:id/sessions', requireAuth, createStorySession);

export default router;
