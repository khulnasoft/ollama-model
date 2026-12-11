import express from 'express';
import { body, validationResult } from 'express-validator';
import createError from 'http-errors';
import asyncHandler from 'express-async-handler';
import { getSettings, updateSettings } from '../settings.js';

export default function settingsRoutes() {
  const router = express.Router();

  /**
   * @swagger
   * /api/settings:
   *   get:
   *     summary: Get UI preferences
   *     tags: [System]
   *     responses:
   *       200:
   *         description: Current settings
   *   put:
   *     summary: Update UI preferences
   *     tags: [System]
   *     responses:
   *       200:
   *         description: Updated settings
   *       400:
   *         description: Invalid settings
   */
  router.get('/settings', (req, res) => res.json(getSettings()));

  router.put(
    '/settings',
    [
      body('pollIntervalMs').optional().isInt({ min: 1000, max: 600000 }),
      body('defaultThink').optional().isIn(['default', 'true', 'false']),
      body('showAllEndpoints').optional().isBoolean(),
    ],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid settings', { errors: errors.array() });
      }
      res.json(updateSettings(req.body));
    }),
  );

  return router;
}
