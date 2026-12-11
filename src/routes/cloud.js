import axios from 'axios';
import express from 'express';
import { body, validationResult } from 'express-validator';
import createError from 'http-errors';
import asyncHandler from 'express-async-handler';
import { assertSafeEndpoint } from '../security.js';

const CLOUD_API = 'https://ollama.com/api';

export default function cloudRoutes({ logger }) {
  const router = express.Router();

  const requireKey = () => {
    if (!process.env.OLLAMA_API_KEY) {
      throw createError(503, 'OLLAMA_API_KEY is not configured');
    }
  };

  const cloudRequest = async (path, data) => {
    try {
      const response = await axios.post(`${CLOUD_API}${path}`, data, {
        headers: { Authorization: `Bearer ${process.env.OLLAMA_API_KEY}` },
        timeout: 30000,
      });
      return response.data;
    } catch (error) {
      logger.error(`Ollama cloud request ${path} failed:`, error);
      throw createError(502, `Ollama cloud request failed: ${error.message}`);
    }
  };

  /**
   * @swagger
   * /api/web_search:
   *   post:
   *     summary: Search the web through Ollama's cloud API
   *     tags: [Cloud]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [query]
   *             properties:
   *               query:
   *                 type: string
   *               max_results:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Search results
   *       503:
   *         description: OLLAMA_API_KEY is not configured
   */
  router.post(
    '/web_search',
    [
      body('query').isString().trim().notEmpty().withMessage('Query is required'),
      body('max_results').optional().isInt({ min: 1, max: 10 }),
    ],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      requireKey();
      const { query, max_results } = req.body;
      const data = { query };
      if (max_results !== undefined) data.max_results = max_results;
      res.json(await cloudRequest('/web_search', data));
    }),
  );

  /**
   * @swagger
   * /api/web_fetch:
   *   post:
   *     summary: Fetch a web page through Ollama's cloud API
   *     tags: [Cloud]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [url]
   *             properties:
   *               url:
   *                 type: string
   *     responses:
   *       200:
   *         description: Page title, content and links
   *       503:
   *         description: OLLAMA_API_KEY is not configured
   */
  router.post(
    '/web_fetch',
    [body('url').isString().trim().notEmpty().withMessage('URL is required')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      requireKey();
      try {
        await assertSafeEndpoint(req.body.url);
      } catch (error) {
        throw createError(400, `Unsafe URL: ${error.message}`);
      }
      res.json(await cloudRequest('/web_fetch', { url: req.body.url }));
    }),
  );

  return router;
}
