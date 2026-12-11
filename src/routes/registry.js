import express from 'express';
import { body, param, validationResult } from 'express-validator';
import createError from 'http-errors';
import asyncHandler from 'express-async-handler';

export default function registryRoutes({ client, logger }) {
  const router = express.Router();

  /**
   * @swagger
   * /api/push:
   *   post:
   *     summary: Push a model to a registry (NDJSON stream)
   *     tags: [Models]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [model]
   *             properties:
   *               model:
   *                 type: string
   *               insecure:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Streaming push progress
   */
  router.post(
    '/push',
    [body('model').isString().trim().notEmpty().withMessage('Model name is required')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      const { model, insecure } = req.body;
      const data = { model, stream: true };
      if (insecure !== undefined) data.insecure = insecure;
      logger.info(`Pushing model: ${model}`);
      await client.stream(res, {
        path: '/api/push',
        data,
        label: `push model ${model}`,
        successFields: { model },
      });
    }),
  );

  /**
   * @swagger
   * /api/blobs/{digest}:
   *   post:
   *     summary: Upload a blob by SHA-256 digest
   *     tags: [Models]
   *     parameters:
   *       - in: path
   *         name: digest
   *         required: true
   *         schema:
   *           type: string
   *         example: sha256:9f6c1b...
   *     responses:
   *       201:
   *         description: Blob accepted
   *       400:
   *         description: Invalid digest or empty payload
   */
  router.post(
    '/blobs/:digest',
    [param('digest').matches(/^sha256:[a-f0-9]{64}$/).withMessage('Invalid SHA-256 digest')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw createError(400, 'Blob payload is required');
      }
      try {
        const response = await client.request(`/api/blobs/${req.params.digest}`, {
          method: 'POST',
          data: req.body,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
        res.status(response.status).json({ success: true, digest: req.params.digest });
      } catch (error) {
        logger.error(`Blob upload failed for ${req.params.digest}:`, error);
        throw createError(502, 'Blob upload failed', { error: error.message });
      }
    }),
  );

  return router;
}
