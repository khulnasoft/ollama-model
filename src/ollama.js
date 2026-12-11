import axios from 'axios';
import createError from 'http-errors';

const normalize = (url) => url.replace(/\/+$/, '');

export function createOllamaClient({
  endpoints,
  initialEndpoint,
  timeout = 30000,
  logger = console,
} = {}) {
  const configured = endpoints && endpoints.length > 0 ? endpoints : ['http://localhost:11434'];
  let active = initialEndpoint || configured[0];

  const listEndpoints = () =>
    configured.map((url) => ({ url, active: url === active }));

  const request = async (path, options = {}, base = active) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeout ?? timeout);
    try {
      return await axios({
        ...options,
        url: `${normalize(base)}${path}`,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  const probe = async (url) => axios.get(`${normalize(url)}/api/tags`, { timeout: 5000 });

  const stream = async (
    res,
    { path, data, label, successFields = {}, contentType = 'application/x-ndjson', headers = {} },
  ) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.on('close', abort);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');

    try {
      const response = await axios({
        method: 'POST',
        url: `${normalize(active)}${path}`,
        data,
        responseType: 'stream',
        signal: controller.signal,
        timeout: 0,
        headers,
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

  return {
    get endpoint() {
      return active;
    },
    set endpoint(value) {
      active = value;
    },
    endpoints: configured,
    listEndpoints,
    request,
    probe,
    stream,
  };
}
