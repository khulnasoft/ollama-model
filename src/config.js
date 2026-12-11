import { fileURLToPath } from 'node:url';
import pino from 'pino';
import swaggerJSDoc from 'swagger-jsdoc';

export const isProduction = process.env.NODE_ENV === 'production';

export const PORT = process.env.PORT || 3000;

export const endpoints = (process.env.OLLAMA_ENDPOINTS || 'http://localhost:11434')
  .split(',')
  .map((endpoint) => endpoint.trim())
  .filter(Boolean);

export const requestTimeout = parseInt(process.env.REQUEST_TIMEOUT || '30000', 10);

export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: {
    paths: ['req.headers.authorization', 'req.headers["x-api-key"]', 'req.headers.cookie'],
    censor: '[Redacted]',
  },
  ...(isProduction || process.env.NODE_ENV === 'test'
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

const cdnOrigins = ['https://cdn.jsdelivr.net', 'https://unpkg.com'];

export const helmetOptions = {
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
};

const configuredOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
  : [];

export const corsOptions = {
  origin: configuredOrigins.length > 0 ? configuredOrigins : '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key'],
  credentials: configuredOrigins.length > 0,
  maxAge: 600,
};

export const rateLimitOptions = {
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10),
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later.' },
};

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Ollama Model Manager API',
      version: '1.2.0',
      description: 'API for managing and chatting with Ollama models',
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
            size: { type: 'number', format: 'int64' },
            digest: { type: 'string' },
            endpoint: { type: 'string' },
            details: { type: 'object' },
          },
        },
        ChatMessage: {
          type: 'object',
          required: ['role', 'content'],
          properties: {
            role: { type: 'string', enum: ['system', 'user', 'assistant', 'tool'] },
            content: { type: 'string' },
            images: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  },
  apis: [fileURLToPath(new URL('./routes/*.js', import.meta.url))],
});

export function validateEnvironment() {
  const required = ['OLLAMA_ENDPOINTS'];
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    logger.error(`Missing required environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }
}
