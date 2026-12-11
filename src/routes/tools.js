import express from 'express';
import { body, validationResult } from 'express-validator';
import createError from 'http-errors';
import asyncHandler from 'express-async-handler';

export default function toolRoutes({ client, logger }) {
  const router = express.Router();

  /**
   * @swagger
   * /api/create:
   *   post:
   *     summary: Create or copy a model (NDJSON stream)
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
   *                 example: my-llama
   *               from:
   *                 type: string
   *                 description: Base model to copy
   *                 example: llama2:latest
   *               modelfile:
   *                 type: string
   *                 description: Full Modelfile contents
   *               system:
   *                 type: string
   *               template:
   *                 type: string
   *               parameters:
   *                 type: object
   *     responses:
   *       200:
   *         description: Streaming creation progress
   *       400:
   *         description: Invalid request
   */
  router.post(
    '/create',
    [
      body('model').isString().trim().notEmpty().withMessage('Model name is required'),
      body('modelfile').optional().isString().notEmpty(),
      body('from').optional().isString().notEmpty(),
    ],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }

      const { model, modelfile, from, system, template, parameters, license, messages } = req.body;
      if (!modelfile && !from) {
        throw createError(400, 'Either modelfile or from is required');
      }

      const data = { model, stream: true };
      if (modelfile) data.modelfile = modelfile;
      else data.from = from;
      for (const [key, value] of Object.entries({ system, template, parameters, license, messages })) {
        if (value !== undefined) data[key] = value;
      }

      logger.info(`Creating model: ${model}`);
      await client.stream(res, {
        path: '/api/create',
        data,
        label: `create model ${model}`,
        successFields: { model },
      });
    }),
  );

  /**
   * @swagger
   * /api/embed:
   *   post:
   *     summary: Generate embeddings
   *     tags: [Models]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [model, input]
   *             properties:
   *               model:
   *                 type: string
   *               input:
   *                 oneOf:
   *                   - type: string
   *                   - type: array
   *                     items:
   *                       type: string
   *     responses:
   *       200:
   *         description: Embedding vectors
   *       502:
   *         description: Upstream request failed
   */
  router.post(
    '/embed',
    [
      body('model').isString().trim().notEmpty().withMessage('Model name is required'),
      body('input')
        .custom((value) =>
          typeof value === 'string' ||
          (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')),
        )
        .withMessage('input must be a string or a non-empty array of strings'),
    ],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }

      const { model, input, truncate, dimensions, keep_alive, options } = req.body;
      const data = { model, input };
      for (const [key, value] of Object.entries({ truncate, dimensions, keep_alive, options })) {
        if (value !== undefined) data[key] = value;
      }

      try {
        const response = await client.request('/api/embed', { method: 'POST', data });
        res.json(response.data);
      } catch (error) {
        logger.error(`Failed to embed with model ${model}:`, error);
        throw createError(502, 'Failed to generate embeddings', { error: error.message });
      }
    }),
  );

  return router;
}
