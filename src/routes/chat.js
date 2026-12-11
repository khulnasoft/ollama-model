import express from 'express';
import { body, validationResult } from 'express-validator';
import createError from 'http-errors';
import asyncHandler from 'express-async-handler';

export default function chatRoutes({ client, logger }) {
  const router = express.Router();

  /**
   * @swagger
   * /api/chat:
   *   post:
   *     summary: Stream a chat completion from a model
   *     tags: [Chat]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [model, messages]
   *             properties:
   *               model:
   *                 type: string
   *                 example: llama2:latest
   *               messages:
   *                 type: array
   *                 items:
   *                   $ref: '#/components/schemas/ChatMessage'
   *               think:
   *                 oneOf:
   *                   - type: boolean
   *                   - type: string
   *                   - type: 'null'
   *               stream:
   *                 type: boolean
   *                 default: true
   *               options:
   *                 type: object
   *     responses:
   *       200:
   *         description: NDJSON stream of chat chunks
   *       400:
   *         description: Invalid request
   */
  router.post(
    '/chat',
    [
      body('model').isString().trim().notEmpty().withMessage('Model name is required'),
      body('messages').isArray({ min: 1 }).withMessage('Messages must be a non-empty array'),
      body('messages.*.role')
        .isIn(['system', 'user', 'assistant', 'tool'])
        .withMessage('Invalid message role'),
      body('messages.*.content').isString().withMessage('Message content must be a string'),
      body('stream').optional().isBoolean().withMessage('stream must be a boolean'),
    ],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }

      const { model, messages, stream = true, think, options, format, keep_alive } = req.body;
      const data = { model, messages, stream };
      if (think !== undefined) data.think = think;
      if (options !== undefined) data.options = options;
      if (format !== undefined) data.format = format;
      if (keep_alive !== undefined) data.keep_alive = keep_alive;

      logger.info(`Chat request for model: ${model}`);
      await client.stream(res, {
        path: '/api/chat',
        data,
        label: `chat with ${model}`,
      });
    }),
  );

  return router;
}
