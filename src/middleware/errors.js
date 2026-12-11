import createError from 'http-errors';
import { isProduction, logger } from '../config.js';

export const notFound = (req, res, next) => {
  next(createError(404, `Not Found - ${req.originalUrl}`));
};

export const errorHandler = (err, req, res, _next) => {
  const status = err.status || 500;
  const isNotFound = status === 404;

  if (isNotFound) logger.info(`404 Not Found: ${req.method} ${req.originalUrl}`);
  else logger.error(`Error [${status}]: ${err.message}`, { path: req.path, method: req.method });

  res.status(status).json({
    success: false,
    message: err.message || 'Internal Server Error',
    ...(err.errors && { errors: err.errors }),
    ...(err.failed && { failed: err.failed }),
    ...(!isProduction && err.stack && { stack: err.stack }),
  });
};
