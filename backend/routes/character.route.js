import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createCharacter,
  getCharacters,
  getCharacter,
  updateCharacter,
  deleteCharacter,
  toggleLikeCharacter,
  parseWikiPreview,
  generateCharacterAI,
  generateCharacterImage,
  generateCharacterExpressions
} from '../controllers/character.controller.js';

import { optionalAuth, requireAuth } from '../middlewares/auth.js';

const router = express.Router();

const testRateScale = process.env.NODE_ENV === 'test'
  ? Math.max(1, Math.min(100, Number(process.env.TEST_RATE_LIMIT_MULTIPLIER) || 1))
  : 1;

const characterImageRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30 * testRateScale,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: {
      message: 'High-frequency request limit reached for AI image generation. Please slow down.',
      code: 429
    }
  }
});

// Wiki preview & AI generation endpoints
router.post('/character/parse-wiki', parseWikiPreview);
router.post('/character/generate', generateCharacterAI);
router.post('/character/generate-image', characterImageRateLimiter, requireAuth, generateCharacterImage);
router.post('/character/generate-expressions', characterImageRateLimiter, requireAuth, generateCharacterExpressions);

// Character CRUD endpoints (supporting both /character and /characters conventions)
router.post('/character', optionalAuth, createCharacter);
router.post('/characters', optionalAuth, createCharacter);
router.get('/characters', getCharacters);
router.get('/character/:id', getCharacter);
router.get('/characters/:id', getCharacter);
router.put('/character/:id', requireAuth, updateCharacter);
router.put('/characters/:id', requireAuth, updateCharacter);
router.delete('/character/:id', requireAuth, deleteCharacter);
router.delete('/characters/:id', requireAuth, deleteCharacter);
router.post('/character/:id/like', requireAuth, toggleLikeCharacter);

export default router;
