import express from 'express';
import { body, param, validationResult } from 'express-validator';
import createError from 'http-errors';
import asyncHandler from 'express-async-handler';

const withDetails = (model, details) => {
  const d = details?.details || {};
  return {
    ...model,
    details: {
      parent_model: d.parent_model || '',
      format: d.format || '',
      family: d.family || '',
      families: d.families || [],
      parameter_size: d.parameter_size || '',
      quantization_level: d.quantization_level || '',
    },
  };
};

export default function modelRoutes({ client, logger }) {
  const router = express.Router();

  /**
   * @swagger
   * /api/models:
   *   get:
   *     summary: List installed models (optionally from all endpoints)
   *     tags: [Models]
   *     parameters:
   *       - in: query
   *         name: all
   *         schema:
   *           type: boolean
   *         description: Aggregate models from every configured endpoint
   *     responses:
   *       200:
   *         description: Sorted list of models
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Model'
   */
  router.get(
    '/models',
    asyncHandler(async (req, res) => {
      if (req.query.all === 'true') {
        const results = await Promise.allSettled(
          client.endpoints.map(async (url) => {
            const response = await client.request('/api/tags', {}, url);
            return (response.data.models || []).map((model) => ({ ...model, endpoint: url }));
          }),
        );
        const online = results.filter((result) => result.status === 'fulfilled');
        if (online.length === 0) {
          throw createError(502, 'Failed to fetch models from all endpoints');
        }
        results
          .filter((result) => result.status === 'rejected')
          .forEach((result) => logger.warn(`Endpoint query failed: ${result.reason.message}`));
        const models = online.flatMap((result) => result.value);
        return res.json(models.sort((a, b) => a.name.localeCompare(b.name)));
      }

      let response;
      try {
        response = await client.request('/api/tags');
      } catch (error) {
        logger.error('Failed to fetch models:', error);
        throw createError(502, 'Failed to fetch models', { error: error.message });
      }

      const models = await Promise.all(
        (response.data.models || []).map(async (model) => {
          try {
            const details = await client.request('/api/show', {
              method: 'POST',
              data: { name: model.name },
              timeout: 10000,
            });
            return withDetails(model, details.data);
          } catch (error) {
            logger.warn(`Failed to get details for model ${model.name}:`, error.message);
            return model;
          }
        }),
      );

      res.json(models.sort((a, b) => a.name.localeCompare(b.name)));
    }),
  );

  /**
   * @swagger
   * /api/models/{name}:
   *   get:
   *     summary: Inspect a model (modelfile, template, parameters, thinking controls)
   *     tags: [Models]
   *     parameters:
   *       - in: path
   *         name: name
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Full /api/show response
   *       502:
   *         description: Upstream request failed
   */
  router.get(
    '/models/:name',
    [param('name').notEmpty().withMessage('Model name is required')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid model name', { errors: errors.array() });
      }
      try {
        const response = await client.request('/api/show', {
          method: 'POST',
          data: { name: req.params.name },
        });
        res.json(response.data);
      } catch (error) {
        logger.error(`Failed to inspect model ${req.params.name}:`, error);
        throw createError(502, 'Failed to inspect model', { error: error.message });
      }
    }),
  );

  /**
   * @swagger
   * /api/models:
   *   delete:
   *     summary: Delete one or more models
   *     tags: [Models]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [models]
   *             properties:
   *               models:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: All models deleted
   *       207:
   *         description: Some models could not be deleted
   */
  router.delete(
    '/models',
    [
      body('models').isArray({ min: 1 }).withMessage('Models must be a non-empty array'),
      body('models.*').isString().notEmpty().withMessage('Each model must be a name'),
    ],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }

      const { models } = req.body;
      const results = await Promise.allSettled(
        models.map((name) =>
          client.request('/api/delete', { method: 'DELETE', data: { name }, timeout: 30000 }),
        ),
      );

      const failed = results
        .map((result, index) => ({
          model: models[index],
          error: result.status === 'rejected' ? result.reason.message : null,
        }))
        .filter((item) => item.error);

      if (failed.length === models.length) {
        throw createError(502, 'Failed to delete all models', { failed });
      }
      if (failed.length > 0) {
        logger.warn(`Failed to delete some models: ${JSON.stringify(failed)}`);
        return res.status(207).json({
          success: true,
          message: 'Some models could not be deleted',
          failed,
          deleted: models.length - failed.length,
        });
      }

      res.json({ success: true, message: 'Models deleted successfully', count: models.length });
    }),
  );

  /**
   * @swagger
   * /api/pull:
   *   post:
   *     summary: Pull a model from Ollama Hub (NDJSON stream)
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
   *     responses:
   *       200:
   *         description: Streaming pull progress
   */
  router.post(
    '/pull',
    [body('model').isString().trim().notEmpty().withMessage('Model name is required')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      const { model } = req.body;
      logger.info(`Pulling model: ${model}`);
      await client.stream(res, {
        path: '/api/pull',
        data: { name: model },
        label: `pull model ${model}`,
        successFields: { model },
      });
    }),
  );

  /**
   * @swagger
   * /api/update-model:
   *   post:
   *     summary: Update a model by re-pulling it (NDJSON stream)
   *     tags: [Models]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [modelName]
   *             properties:
   *               modelName:
   *                 type: string
   *     responses:
   *       200:
   *         description: Streaming update progress
   */
  router.post(
    '/update-model',
    [body('modelName').isString().trim().notEmpty().withMessage('Model name is required')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      const { modelName } = req.body;
      logger.info(`Updating model: ${modelName}`);
      await client.stream(res, {
        path: '/api/pull',
        data: { name: modelName },
        label: `update model ${modelName}`,
        successFields: { model: modelName, operation: 'update' },
      });
    }),
  );

  /**
   * @swagger
   * /api/ps:
   *   get:
   *     summary: List running models
   *     tags: [Models]
   *     responses:
   *       200:
   *         description: Running models
   */
  router.get(
    '/ps',
    asyncHandler(async (req, res) => {
      try {
        const response = await client.request('/api/ps');
        res.json(response.data);
      } catch (error) {
        logger.error('Failed to fetch running models:', error);
        throw createError(502, 'Failed to fetch running models', { error: error.message });
      }
    }),
  );

  /**
   * @swagger
   * /api/run:
   *   post:
   *     summary: Load a model into memory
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
   *               keep_alive:
   *                 oneOf:
   *                   - type: string
   *                   - type: number
   *     responses:
   *       200:
   *         description: Model loaded
   */
  router.post(
    '/run',
    [body('model').isString().trim().notEmpty().withMessage('Model name is required')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      const { model, keep_alive = '5m' } = req.body;
      try {
        await client.request('/api/generate', {
          method: 'POST',
          data: { model, prompt: '', keep_alive, stream: false },
          timeout: 60000,
        });
      } catch (error) {
        logger.error(`Failed to run model ${model}:`, error);
        throw createError(502, `Failed to run model ${model}`, { error: error.message });
      }
      logger.info(`Model loaded: ${model}`);
      res.json({ success: true, message: `${model} loaded`, model });
    }),
  );

  /**
   * @swagger
   * /api/stop:
   *   post:
   *     summary: Unload a running model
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
   *     responses:
   *       200:
   *         description: Model unloaded
   */
  router.post(
    '/stop',
    [body('model').isString().trim().notEmpty().withMessage('Model name is required')],
    asyncHandler(async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        throw createError(400, 'Invalid request', { errors: errors.array() });
      }
      const { model } = req.body;
      try {
        await client.request('/api/ps', { method: 'DELETE', data: { name: model } });
      } catch (error) {
        logger.error(`Failed to stop model ${model}:`, error);
        throw createError(502, `Failed to stop model ${model}`, { error: error.message });
      }
      logger.info(`Model unloaded: ${model}`);
      res.json({ success: true, message: `${model} unloaded`, model });
    }),
  );

  return router;
}
