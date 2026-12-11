import express from 'express';
import { body, validationResult } from 'express-validator';
import createError from 'http-errors';
import asyncHandler from 'express-async-handler';
import { assertSafeEndpoint } from '../security.js';

export default function endpointRoutes({ client, logger }) {
  const router = express.Router();

  /**
   * @swagger
   * /api/endpoints:
   *   get:
   *     summary: List configured Ollama endpoints
   *     tags: [Endpoints]
   *     parameters:
   *       - in: query
   *         name: health
   *         schema:
   *           type: boolean
   *         description: Probe each endpoint and include online status
   *     responses:
   *       200:
   *         description: Available endpoints
   */
  router.get(
    '/endpoints',
    asyncHandler(async (req, res) => {
      const endpoints = client.listEndpoints();
      if (req.query.health !== 'true') return res.json(endpoints);

      const checked = await Promise.all(
        endpoints.map(async (endpoint) => {
          try {
            await client.probe(endpoint.url);
            return { ...endpoint, status: 'online' };
          } catch (error) {
            logger.warn(`Endpoint ${endpoint.url} is offline: ${error.message}`);
            return { ...endpoint, status: 'offline' };
          }
        }),
      );
      res.json(checked);
    }),
  );

  /**
   * @swagger
   * /api/set-endpoint:
   *   post:
   *     summary: Validate and activate an Ollama endpoint
   *     tags: [Endpoints]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [endpoint]
   *             properties:
   *               endpoint:
   *                 type: string
   *                 example: http://localhost:11434
   *     responses:
   *       200:
   *         description: Endpoint activated
   *       400:
   *         description: Invalid or unreachable endpoint
   */
  router.post(
    '/set-endpoint',
    [
      body('endpoint')
        .isURL({ protocols: ['http', 'https'], require_tld: false })
        .withMessage('Valid HTTP(S) URL is required'),
    ],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid endpoint', { errors: errors.array() });
      }

      const { endpoint } = req.body;
      try {
        await assertSafeEndpoint(endpoint, client.endpoints);
      } catch (error) {
        throw createError(400, `Unsafe endpoint: ${error.message}`);
      }

      try {
        await client.probe(endpoint);
      } catch (error) {
        logger.error(`Failed to connect to Ollama endpoint ${endpoint}:`, error);
        throw createError(400, `Failed to connect to endpoint: ${error.message}`);
      }

      client.endpoint = endpoint;
      logger.info(`Ollama endpoint set to: ${endpoint}`);
      res.json({ success: true, message: 'Endpoint set successfully', endpoint });
    }),
  );

  return router;
}
