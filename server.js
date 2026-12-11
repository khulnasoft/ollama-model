import 'dotenv/config';
import { createApp } from './src/app.js';
import {
  endpoints,
  isProduction,
  logger,
  PORT,
  requestTimeout,
  validateEnvironment,
} from './src/config.js';
import { createOllamaClient } from './src/ollama.js';

validateEnvironment();

const client = createOllamaClient({ endpoints, timeout: requestTimeout, logger });
const app = createApp({ client });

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
