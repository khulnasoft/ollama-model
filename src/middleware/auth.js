import { createHash, timingSafeEqual } from 'node:crypto';
import createError from 'http-errors';

const digest = (value) => createHash('sha256').update(value).digest();

const secureEqual = (provided, expected) => timingSafeEqual(digest(provided), digest(expected));

export const apiKeyAuth = (req, res, next) => {
  if (!process.env.API_KEY) return next();

  const provided = req.headers['x-api-key'];
  if (typeof provided !== 'string' || !secureEqual(provided, process.env.API_KEY)) {
    return next(createError(401, 'Invalid API key'));
  }
  next();
};
