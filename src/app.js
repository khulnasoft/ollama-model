import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import pinoHttp from 'pino-http';

import {
  corsOptions,
  helmetOptions,
  isProduction,
  logger,
  rateLimitOptions,
  swaggerSpec,
} from './config.js';
import { createOllamaClient } from './ollama.js';
import { apiKeyAuth } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/errors.js';
import systemRoutes from './routes/system.js';
import endpointRoutes from './routes/endpoints.js';
import modelRoutes from './routes/models.js';
import chatRoutes from './routes/chat.js';
import toolRoutes from './routes/tools.js';
import { openaiProxy } from './routes/openai.js';
import cloudRoutes from './routes/cloud.js';
import registryRoutes from './routes/registry.js';
import statsRoutes from './routes/stats.js';
import settingsRoutes from './routes/settings.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

export function createApp({
  client = createOllamaClient(),
  enableSwagger = process.env.ENABLE_SWAGGER !== 'false',
} = {}) {
  const app = express();

  app.use(pinoHttp({ logger }));
  app.use(helmet(helmetOptions));
  app.use(cors(corsOptions));
  app.use(rateLimit(rateLimitOptions));
  app.use('/api/blobs', express.raw({ type: '*/*', limit: '1gb' }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(compression());

  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);

  if (isProduction && process.env.FORCE_HTTPS === 'true') {
    app.use((req, res, next) => {
      if (req.headers['x-forwarded-proto'] !== 'https') {
        return res.redirect(301, `https://${req.headers.host}${req.url}`);
      }
      next();
    });
  }

  app.use(
    express.static(publicDir, {
      maxAge: isProduction ? '1y' : '0',
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'public, max-age=0');
      },
    }),
  );

  app.use('/api', apiKeyAuth);
  app.use('/api', endpointRoutes({ client, logger }));
  app.use('/api', modelRoutes({ client, logger }));
  app.use('/api', chatRoutes({ client, logger }));
  app.use('/api', toolRoutes({ client, logger }));
  app.use('/api', registryRoutes({ client, logger }));
  app.use('/api', cloudRoutes({ logger }));
  app.use('/api', statsRoutes({ client }));
  app.use('/api', settingsRoutes());

  app.use('/v1', apiKeyAuth);
  app.use('/v1', openaiProxy({ client, logger }));

  app.use('/', systemRoutes({ swaggerSpec, enableSwagger }));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

export { createOllamaClient };
