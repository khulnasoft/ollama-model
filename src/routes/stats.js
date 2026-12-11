import express from 'express';
import asyncHandler from 'express-async-handler';

export default function statsRoutes({ client }) {
  const router = express.Router();

  /**
   * @swagger
   * /api/stats:
   *   get:
   *     summary: Aggregate dashboard statistics
   *     tags: [System]
   *     responses:
   *       200:
   *         description: Model, running and endpoint counts
   */
  router.get(
    '/stats',
    asyncHandler(async (req, res) => {
      const [tags, ps] = await Promise.allSettled([
        client.request('/api/tags'),
        client.request('/api/ps'),
      ]);

      const models = tags.status === 'fulfilled' ? tags.value.data.models || [] : [];
      const running = ps.status === 'fulfilled' ? ps.value.data.models || [] : [];

      res.json({
        endpoint: client.endpoint,
        endpoints: client.listEndpoints().length,
        models: models.length,
        running: running.length,
        totalBytes: models.reduce((sum, model) => sum + (model.size || 0), 0),
        vramBytes: running.reduce((sum, model) => sum + (model.size_vram || 0), 0),
        uptimeSeconds: Math.floor(process.uptime()),
      });
    }),
  );

  return router;
}
