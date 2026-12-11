import express from 'express';
import swaggerUi from 'swagger-ui-express';

export default function systemRoutes({ swaggerSpec, enableSwagger }) {
  const router = express.Router();

  /**
   * @swagger
   * /health:
   *   get:
   *     summary: Health check
   *     tags: [System]
   *     responses:
   *       200:
   *         description: Service is healthy
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 status:
   *                   type: string
   *                   example: ok
   */
  router.get('/health', (req, res) => res.json({ status: 'ok' }));

  if (enableSwagger !== false) {
    router.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
    router.get('/swagger.json', (req, res) => res.json(swaggerSpec));
  }

  return router;
}
