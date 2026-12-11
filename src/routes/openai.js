import asyncHandler from 'express-async-handler';
import createError from 'http-errors';

export function openaiProxy({ client, logger }) {
  /**
   * @swagger
   * /v1/{path}:
   *   get:
   *     summary: OpenAI-compatible pass-through
   *     tags: [OpenAI]
   *     parameters:
   *       - in: path
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Upstream OpenAI-compatible response
   *   post:
   *     summary: OpenAI-compatible pass-through (supports streaming)
   *     tags: [OpenAI]
   *     parameters:
   *       - in: path
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Upstream OpenAI-compatible response
   */
  return asyncHandler(async (req, res) => {
    const [pathname, search = ''] = req.originalUrl.split('?');
    const headers = {};
    if (req.headers.authorization) headers.Authorization = req.headers.authorization;

    const body = req.body && Object.keys(req.body).length > 0 ? req.body : undefined;

    try {
      if (body?.stream === true) {
        await client.stream(res, {
          path: search ? `${pathname}?${search}` : pathname,
          data: body,
          headers,
          contentType: 'text/event-stream',
          label: `OpenAI request ${pathname}`,
        });
        return;
      }

      const response = await client.request(pathname, {
        method: req.method,
        data: body,
        params: req.query,
        headers,
      });
      res.status(response.status).json(response.data);
    } catch (error) {
      logger.error(`OpenAI proxy failed for ${pathname}:`, error);
      throw createError(502, `OpenAI request failed: ${error.message}`);
    }
  });
}
