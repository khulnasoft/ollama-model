import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import axios from 'axios';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import { body, validationResult } from 'express-validator';
import createError from 'http-errors';
import pino from 'pino';
import pinoHttp from 'pino-http';
import swaggerJSDoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import asyncHandler from 'express-async-handler';

const isProduction = process.env.NODE_ENV === 'production';

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: {
    paths: ['req.headers.authorization', 'req.headers["x-api-key"]', 'req.headers.cookie'],
    censor: '[Redacted]',
  },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        },
      }),
});

const app = express();

app.use(pinoHttp({ logger }));

const requiredEnvVars = ['OLLAMA_ENDPOINTS'];
const missingVars = requiredEnvVars.filter((name) => !process.env[name]);
if (missingVars.length > 0) {
  logger.error(`Missing required environment variables: ${missingVars.join(', ')}`);
  process.exit(1);
}

const cdnOrigins = ['https://cdn.jsdelivr.net', 'https://unpkg.com'];

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ['\'self\''],
        scriptSrc: ['\'self\'', ...cdnOrigins],
        styleSrc: ['\'self\'', ...cdnOrigins],
        imgSrc: ['\'self\'', 'data:'],
        connectSrc: ['\'self\''],
        fontSrc: ['\'self\'', ...cdnOrigins],
        objectSrc: ['\'none\''],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginEmbedderPolicy: true,
    crossOriginOpenerPolicy: true,
    crossOriginResourcePolicy: { policy: 'same-site' },
    dnsPrefetchControl: true,
    frameguard: { action: 'deny' },
    hidePoweredBy: true,
    hsts: { maxAge: 15552000, includeSubDomains: true },
    ieNoOpen: true,
    noSniff: true,
    xssFilter: true,
  }),
);

const configuredOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
  : [];

const corsOptions = {
  origin: configuredOrigins.length > 0 ? configuredOrigins : '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key'],
  credentials: configuredOrigins.length > 0,
  maxAge: 600,
};
app.use(cors(corsOptions));

app.use(
  rateLimit({
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10),
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests, please try again later.' },
  }),
);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(compression());

if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

if (isProduction && process.env.FORCE_HTTPS === 'true') {
  app.use((req, res, next) => {
    if (req.headers['x-forwarded-proto'] !== 'https') {
      return res.redirect(301, `https://${req.headers.host}${req.url}`);
    }
    next();
  });
}

const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Ollama Model Manager API',
      version: '1.0.0',
      description: 'API for managing Ollama models',
      contact: {
        name: 'KhulnaSoft Lab',
        url: 'https://github.com/khulnasoft/ollama-model',
      },
      license: { name: 'MIT', url: 'https://opensource.org/licenses/MIT' },
    },
    servers: [{ url: 'http://localhost:3000', description: 'Development server' }],
    components: {
      securitySchemes: {
        apiKey: { type: 'apiKey', name: 'x-api-key', in: 'header' },
      },
      schemas: {
        Model: {
          type: 'object',
          properties: {
            name: { type: 'string', example: 'llama2:latest' },
            size: { type: 'number', format: 'int64', example: 3822629608 },
            digest: { type: 'string' },
            details: {
              type: 'object',
              properties: {
                parent_model: { type: 'string' },
                format: { type: 'string', example: 'gguf' },
                family: { type: 'string', example: 'llama' },
                families: { type: 'array', items: { type: 'string' } },
                parameter_size: { type: 'string', example: '7B' },
                quantization_level: { type: 'string', example: 'Q4_0' },
              },
            },
          },
        },
        RunningModel: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            model: { type: 'string' },
            size: { type: 'number' },
            size_vram: { type: 'number' },
            expires_at: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  },
  apis: ['./server.js'],
};

const swaggerSpec = swaggerJSDoc(swaggerOptions);

if (process.env.ENABLE_SWAGGER !== 'false') {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
}
app.get('/swagger.json', (req, res) => res.json(swaggerSpec));

app.use(
  express.static('public', {
    maxAge: isProduction ? '1y' : '0',
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'public, max-age=0');
    },
  }),
);

const apiKeyAuth = (req, res, next) => {
  if (process.env.API_KEY) {
    const provided = req.headers['x-api-key'];
    if (!provided || provided !== process.env.API_KEY) {
      return next(createError(401, 'Invalid API key'));
    }
  }
  next();
};
app.use('/api', apiKeyAuth);

/**
 * @swagger
 * /health:
 *   get:
 *     summary: Health check
 *     tags: [System]
 *     responses:
 *       200:
 *         description: Service is healthy
 */
app.get('/health', (req, res) => res.json({ status: 'ok' }));

let ollamaEndpoint = process.env.OLLAMA_ENDPOINTS.split(',')[0].trim();

const getEndpoints = () =>
  process.env.OLLAMA_ENDPOINTS.split(',')
    .map((endpoint) => endpoint.trim())
    .filter(Boolean)
    .map((url) => ({ url, active: url === ollamaEndpoint }));

const ollamaRequest = async (path, options = {}) => {
  const controller = new AbortController();
  const timeout = parseInt(process.env.REQUEST_TIMEOUT || '30000', 10);
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await axios({
      ...options,
      url: `${ollamaEndpoint}${path}`,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

const streamFromOllama = async (res, { data, label, successFields = {} }) => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.on('close', abort);

  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');

  try {
    const response = await axios({
      method: 'POST',
      url: `${ollamaEndpoint}/api/pull`,
      data,
      responseType: 'stream',
      signal: controller.signal,
      timeout: 0,
    });

    response.data.on('error', (error) => {
      if (controller.signal.aborted) return;
      logger.error(`Error streaming ${label}:`, error);
      if (res.headersSent) res.end();
      else res.status(502).json({ success: false, message: `Failed to ${label}`, error: error.message });
    });

    response.data.on('end', () => {
      if (!res.headersSent) {
        res.end(JSON.stringify({ status: 'success', ...successFields }));
      }
    });

    response.data.pipe(res);
  } catch (error) {
    if (controller.signal.aborted) return;
    logger.error(`Failed to ${label}:`, error);
    throw createError(502, `Failed to ${label}: ${error.message}`);
  } finally {
    res.off('close', abort);
  }
};

/**
 * @swagger
 * /api/endpoints:
 *   get:
 *     summary: List configured Ollama endpoints
 *     tags: [Endpoints]
 *     responses:
 *       200:
 *         description: Available endpoints with the active flag
 */
app.get('/api/endpoints', (req, res) => res.json(getEndpoints()));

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
app.post(
  '/api/set-endpoint',
  [body('endpoint').isURL({ require_tld: false }).withMessage('Valid URL is required')],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      throw createError(400, 'Invalid endpoint', { errors: errors.array() });
    }

    const { endpoint } = req.body;
    try {
      await axios.get(`${endpoint}/api/tags`, { timeout: 5000 });
    } catch (error) {
      logger.error(`Failed to connect to Ollama endpoint ${endpoint}:`, error);
      throw createError(400, `Failed to connect to endpoint: ${error.message}`);
    }

    ollamaEndpoint = endpoint;
    logger.info(`Ollama endpoint set to: ${endpoint}`);
    res.json({ success: true, message: 'Endpoint set successfully', endpoint });
  }),
);

/**
 * @swagger
 * /api/models:
 *   get:
 *     summary: List installed models with details
 *     tags: [Models]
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
app.get(
  '/api/models',
  asyncHandler(async (req, res) => {
    let response;
    try {
      response = await ollamaRequest('/api/tags');
    } catch (error) {
      logger.error('Failed to fetch models:', error);
      throw createError(502, 'Failed to fetch models', { error: error.message });
    }

    const models = await Promise.all(
      (response.data.models || []).map(async (model) => {
        try {
          const details = await ollamaRequest('/api/show', {
            method: 'POST',
            data: { name: model.name },
            timeout: 10000,
          });
          const d = details.data.details || {};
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
 *                 example: ["llama2:latest", "mistral:7b"]
 *     responses:
 *       200:
 *         description: All models deleted
 *       207:
 *         description: Some models could not be deleted
 *       400:
 *         description: Invalid request
 */
app.delete(
  '/api/models',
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
        ollamaRequest('/api/delete', { method: 'DELETE', data: { name }, timeout: 30000 }),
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
 *                 example: llama2:latest
 *     responses:
 *       200:
 *         description: Streaming pull progress
 *       400:
 *         description: Missing model name
 */
app.post(
  '/api/pull',
  [body('model').isString().trim().notEmpty().withMessage('Model name is required')],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      throw createError(400, 'Invalid request', { errors: errors.array() });
    }
    const { model } = req.body;
    logger.info(`Pulling model: ${model}`);
    await streamFromOllama(res, {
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
 *                 example: llama2:latest
 *     responses:
 *       200:
 *         description: Streaming update progress
 *       400:
 *         description: Missing model name
 */
app.post(
  '/api/update-model',
  [body('modelName').isString().trim().notEmpty().withMessage('Model name is required')],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      throw createError(400, 'Invalid request', { errors: errors.array() });
    }
    const { modelName } = req.body;
    logger.info(`Updating model: ${modelName}`);
    await streamFromOllama(res, {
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
 *     summary: List currently running models
 *     tags: [Models]
 *     responses:
 *       200:
 *         description: Running models
 */
app.get(
  '/api/ps',
  asyncHandler(async (req, res) => {
    try {
      const response = await ollamaRequest('/api/ps');
      res.json(response.data);
    } catch (error) {
      logger.error('Failed to fetch running models:', error);
      throw createError(502, 'Failed to fetch running models', { error: error.message });
    }
  }),
);

app.use((req, res, next) => next(createError(404, `Not Found - ${req.originalUrl}`)));

app.use((err, req, res, _next) => {
  const status = err.status || 500;
  const isNotFound = status === 404;

  if (isNotFound) logger.info(`404 Not Found: ${req.method} ${req.originalUrl}`);
  else logger.error(`Error [${status}]: ${err.message}`, { path: req.path, method: req.method });

  const payload = {
    success: false,
    message: err.message || 'Internal Server Error',
    ...(err.errors && { errors: err.errors }),
    ...(err.failed && { failed: err.failed }),
    ...(!isProduction && err.stack && { stack: err.stack }),
  };
  res.status(status).json(payload);
});

const PORT = process.env.PORT || 3000;
let server = null;

if (process.env.NODE_ENV !== 'test') {
  server = app.listen(PORT, '0.0.0.0', () => {
    const address = server.address();
    const host = address.address === '::' ? 'localhost' : address.address;
    logger.info(`Server running at http://${host}:${address.port}`);
    if (!isProduction) {
      logger.info(`API documentation at http://${host}:${address.port}/api-docs`);
    }
    logger.info(`Environment: ${process.env.NODE_ENV || 'development'}`);
    logger.info(`Ollama endpoints: ${process.env.OLLAMA_ENDPOINTS}`);
  });
}

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection:', { promise, reason });
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception:', error);
  process.exit(1);
});

const shutdown = (signal) => {
  logger.info(`Received ${signal}. Shutting down gracefully...`);
  if (!server) {
    process.exit(0);
    return;
  }
  server.close((err) => {
    if (err) {
      logger.error('Error during shutdown:', err);
      process.exit(1);
    }
    logger.info('Server stopped');
    process.exit(0);
  });
  setTimeout(() => {
    logger.error('Forcing shutdown after timeout');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export { app, server };
