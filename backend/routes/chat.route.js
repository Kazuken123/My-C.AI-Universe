import express from 'express';
import {
  sendChatMessage,
  getChatSessions,
  createChatSession,
  getChatSession,
  getStoryLedger,
  getStoryCheckpoints,
  deleteChatSession,
  updateChatMessage,
  rewindChatSession,
  updateSessionRelationship,
  updateSessionVoice,
  updateSessionStoryConfig
} from '../controllers/chat.controller.js';
import { requireAuth } from '../middlewares/auth.js';

const router = express.Router();

// Chat sessions management
router.get('/chats', requireAuth, getChatSessions);
router.post('/chats', requireAuth, createChatSession);
router.get('/chats/:sessionId', requireAuth, getChatSession);
router.get('/chats/:sessionId/story-ledger', requireAuth, getStoryLedger);
router.get('/chats/:sessionId/story-checkpoints', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
}, requireAuth, getStoryCheckpoints);
router.delete('/chats/:sessionId', requireAuth, deleteChatSession);
router.put('/chats/:sessionId/relationship', requireAuth, updateSessionRelationship);
router.put('/chats/:sessionId/voice', requireAuth, updateSessionVoice);
router.put('/chats/:sessionId/story-config', requireAuth, updateSessionStoryConfig);

// Message editing, variant selection, pinning, rating, and rewind
router.put('/chats/:sessionId/messages/:messageId', requireAuth, updateChatMessage);
router.post('/chats/:sessionId/rewind', requireAuth, rewindChatSession);

// Primary chat completion / regeneration / continuation endpoint
router.post('/chat', requireAuth, sendChatMessage);

export default router;
