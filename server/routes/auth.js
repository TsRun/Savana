import express from 'express';
import db from '../models/database.js';

const router = express.Router();

/**
 * GET /api/auth/me
 * Récupère l'utilisateur connecté
 */
router.get('/me', (req, res) => {
  const userId = req.session.user_id;
  console.log(`[AUTH] /api/auth/me - user_id: ${userId}`);

  if (!userId) {
    return res.status(401).json({ error: 'Non authentifié' });
  }

  const userInfo = db.getUserInfo(userId);
  const prefs = db.getUserPreferences(userId);

  res.json({
    user: userInfo,
    preferences: prefs
  });
});

export default router;
