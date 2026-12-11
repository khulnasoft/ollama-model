import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import request from 'supertest';
import { createApp } from '../src/app.js';

const streamMock = jest.fn(async (res, options) => {
  res.setHeader('Content-Type', options.contentType || 'application/x-ndjson');
  res.write(`${JSON.stringify({ status: 'downloading', completed: 5, total: 10 })}\n`);
  res.end(`${JSON.stringify({ status: 'success', ...(options.successFields || {}) })}\n`);
  return options;
});

const requestMock = jest.fn(async (path) => {
  switch (path) {
    case '/api/tags':
      return { status: 200, data: { models: [{ name: 'mistral:7b', size: 100 }, { name: 'llama2:latest', size: 200 }] } };
    case '/api/show':
      return { status: 200, data: { modelfile: 'FROM llama2', details: { family: 'llama', format: 'gguf', parameter_size: '7B' } } };
    case '/api/ps':
      return { status: 200, data: { models: [{ name: 'llama2:latest', size_vram: 100 }] } };
    case '/api/embed':
      return { status: 200, data: { model: 'llama2', embeddings: [[0.1, 0.2]] } };
    default:
      return { status: 200, data: {} };
  }
});

const makeClient = (overrides = {}) => ({
  endpoint: 'http://localhost:11434',
  endpoints: ['http://localhost:11434', 'http://host2:11434'],
  listEndpoints: jest.fn(() => [
    { url: 'http://localhost:11434', active: true },
    { url: 'http://host2:11434', active: false },
  ]),
  request: requestMock,
  probe: jest.fn(async () => ({ data: {} })),
  stream: streamMock,
  ...overrides,
});

let app;
let client;

beforeEach(() => {
  requestMock.mockClear();
  streamMock.mockClear();
  client = makeClient();
  app = createApp({ client });
});

describe('system routes', () => {
  test('GET /health returns ok', async () => {
    const res = await request(app).get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  test('GET /swagger.json serves the generated spec', async () => {
    const res = await request(app).get('/swagger.json').expect(200);
    expect(res.body.info.title).toBe('Ollama Model Manager API');
    expect(res.body.paths).toHaveProperty('/api/chat');
  });

  test('unknown paths use the single error shape', async () => {
    const res = await request(app).get('/missing').expect(404);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('Not Found');
  });
});

describe('endpoint routes', () => {
  test('GET /api/endpoints lists configured endpoints', async () => {
    const res = await request(app).get('/api/endpoints').expect(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0].active).toBe(true);
  });

  test('GET /api/endpoints?health=true probes each endpoint', async () => {
    client.probe = jest.fn(async (url) => {
      if (url.includes('host2')) throw new Error('offline');
      return { data: {} };
    });
    const res = await request(app).get('/api/endpoints?health=true').expect(200);
    expect(res.body.map((e) => e.status)).toEqual(['online', 'offline']);
  });

  test('POST /api/set-endpoint activates a reachable endpoint', async () => {
    const res = await request(app)
      .post('/api/set-endpoint')
      .send({ endpoint: 'http://host2:11434' })
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(client.probe).toHaveBeenCalledWith('http://host2:11434');
    expect(client.endpoint).toBe('http://host2:11434');
  });

  test('POST /api/set-endpoint rejects an invalid URL', async () => {
    const res = await request(app)
      .post('/api/set-endpoint')
      .send({ endpoint: 'ftp://bad' })
      .expect(400);
    expect(res.body.success).toBe(false);
    expect(res.body.errors).toBeDefined();
  });

  test('POST /api/set-endpoint rejects an unreachable endpoint', async () => {
    client.probe = jest.fn(async () => { throw new Error('ECONNREFUSED'); });
    const res = await request(app)
      .post('/api/set-endpoint')
      .send({ endpoint: 'http://host2:11434' })
      .expect(400);
    expect(res.body.message).toContain('Failed to connect');
  });

  test('POST /api/set-endpoint rejects private IP endpoints (SSRF guard)', async () => {
    const res = await request(app)
      .post('/api/set-endpoint')
      .send({ endpoint: 'http://192.168.1.5:11434' })
      .expect(400);
    expect(res.body.message).toContain('Unsafe endpoint');
    expect(client.probe).not.toHaveBeenCalled();
  });

  test('POST /api/set-endpoint rejects credentials in URLs', async () => {
    const res = await request(app)
      .post('/api/set-endpoint')
      .send({ endpoint: 'http://user:pass@example.com:11434' })
      .expect(400);
    expect(res.body.message).toContain('Unsafe endpoint');
  });
});

describe('model routes', () => {
  test('GET /api/models merges details and sorts by name', async () => {
    const res = await request(app).get('/api/models').expect(200);
    expect(res.body.map((m) => m.name)).toEqual(['llama2:latest', 'mistral:7b']);
    expect(res.body[0].details.family).toBe('llama');
  });

  test('GET /api/models?all=true aggregates every endpoint', async () => {
    const res = await request(app).get('/api/models?all=true').expect(200);
    expect(res.body).toHaveLength(4);
    expect(res.body.every((m) => m.endpoint)).toBe(true);
  });

  test('GET /api/models/:name returns the full show payload', async () => {
    const res = await request(app).get('/api/models/llama2:latest').expect(200);
    expect(res.body.modelfile).toBe('FROM llama2');
  });

  test('DELETE /api/models deletes all requested models', async () => {
    const res = await request(app)
      .delete('/api/models')
      .send({ models: ['llama2:latest', 'mistral:7b'] })
      .expect(200);
    expect(res.body).toMatchObject({ success: true, count: 2 });
  });

  test('DELETE /api/models reports partial failure with 207', async () => {
    client.request = jest.fn(async (path, options) => {
      if (options?.data?.name === 'mistral:7b') throw new Error('missing');
      return { data: {} };
    });
    const res = await request(app)
      .delete('/api/models')
      .send({ models: ['llama2:latest', 'mistral:7b'] })
      .expect(207);
    expect(res.body.failed).toHaveLength(1);
    expect(res.body.deleted).toBe(1);
  });

  test('DELETE /api/models validates the body', async () => {
    await request(app).delete('/api/models').send({ models: [] }).expect(400);
  });

  test('POST /api/pull streams from /api/pull', async () => {
    const res = await request(app).post('/api/pull').send({ model: 'llama2' }).expect(200);
    expect(res.text).toContain('"status":"downloading"');
    expect(streamMock.mock.calls[0][1].path).toBe('/api/pull');
  });

  test('POST /api/update-model re-pulls the model', async () => {
    await request(app).post('/api/update-model').send({ modelName: 'llama2' }).expect(200);
    expect(streamMock.mock.calls[0][1]).toMatchObject({
      path: '/api/pull',
      successFields: { operation: 'update' },
    });
  });

  test('GET /api/ps returns running models', async () => {
    const res = await request(app).get('/api/ps').expect(200);
    expect(res.body.models).toHaveLength(1);
  });

  test('POST /api/run loads a model with keep_alive', async () => {
    const res = await request(app).post('/api/run').send({ model: 'llama2' }).expect(200);
    expect(res.body.success).toBe(true);
    expect(client.request).toHaveBeenCalledWith(
      '/api/generate',
      expect.objectContaining({ data: { model: 'llama2', prompt: '', keep_alive: '5m', stream: false } }),
    );
  });

  test('POST /api/stop unloads a model', async () => {
    const res = await request(app).post('/api/stop').send({ model: 'llama2' }).expect(200);
    expect(res.body.success).toBe(true);
    expect(client.request).toHaveBeenCalledWith(
      '/api/ps',
      expect.objectContaining({ method: 'DELETE', data: { name: 'llama2' } }),
    );
  });

  test('upstream failures become 502', async () => {
    client.request = jest.fn(async () => { throw new Error('upstream down'); });
    const res = await request(app).get('/api/ps').expect(502);
    expect(res.body.success).toBe(false);
  });
});

describe('chat route', () => {
  test('POST /api/chat forwards model, messages and think', async () => {
    const body = {
      model: 'llama2',
      messages: [{ role: 'user', content: 'hello' }],
      think: true,
      options: { temperature: 0.2 },
    };
    await request(app).post('/api/chat').send(body).expect(200);
    expect(streamMock.mock.calls[0][1]).toMatchObject({
      path: '/api/chat',
      data: expect.objectContaining({ model: 'llama2', think: true, stream: true }),
    });
  });

  test('POST /api/chat validates messages', async () => {
    const res = await request(app)
      .post('/api/chat')
      .send({ model: 'llama2', messages: [] })
      .expect(400);
    expect(res.body.errors).toBeDefined();
  });

  test('POST /api/chat rejects an invalid role', async () => {
    await request(app)
      .post('/api/chat')
      .send({ model: 'llama2', messages: [{ role: 'nobody', content: 'hi' }] })
      .expect(400);
  });
});

describe('model tools', () => {
  test('POST /api/create streams model creation from a base model', async () => {
    const res = await request(app)
      .post('/api/create')
      .send({ model: 'my-llama', from: 'llama2:latest', system: 'Be brief' })
      .expect(200);
    expect(res.text).toContain('"status":"downloading"');
    expect(streamMock.mock.calls[0][1]).toMatchObject({
      path: '/api/create',
      data: { model: 'my-llama', from: 'llama2:latest', system: 'Be brief' },
    });
  });

  test('POST /api/create requires modelfile or from', async () => {
    await request(app).post('/api/create').send({ model: 'my-llama' }).expect(400);
  });

  test('POST /api/embed returns embedding vectors', async () => {
    const res = await request(app)
      .post('/api/embed')
      .send({ model: 'llama2', input: 'hello' })
      .expect(200);
    expect(res.body.embeddings).toEqual([[0.1, 0.2]]);
    expect(client.request).toHaveBeenCalledWith(
      '/api/embed',
      expect.objectContaining({ method: 'POST', data: { model: 'llama2', input: 'hello' } }),
    );
  });

  test('POST /api/embed validates input type', async () => {
    await request(app).post('/api/embed').send({ model: 'llama2', input: 42 }).expect(400);
  });

  test('POST /api/embed surfaces upstream failures as 502', async () => {
    client.request = jest.fn(async () => { throw new Error('upstream down'); });
    const res = await request(app)
      .post('/api/embed')
      .send({ model: 'llama2', input: 'hello' })
      .expect(502);
    expect(res.body.success).toBe(false);
  });
});

describe('OpenAI-compatible pass-through', () => {
  test('GET /v1/models proxies to the active endpoint', async () => {
    client.request = jest.fn(async () => ({ status: 200, data: { object: 'list', data: [] } }));
    const res = await request(app).get('/v1/models').expect(200);
    expect(res.body.object).toBe('list');
    expect(client.request).toHaveBeenCalledWith('/v1/models', expect.objectContaining({ method: 'GET' }));
  });

  test('POST /v1/chat/completions with stream uses SSE', async () => {
    await request(app)
      .post('/v1/chat/completions')
      .send({ model: 'llama2', messages: [{ role: 'user', content: 'hi' }], stream: true })
      .expect(200);
    expect(streamMock.mock.calls[0][1]).toMatchObject({
      path: '/v1/chat/completions',
      contentType: 'text/event-stream',
    });
  });

  test('forwards an authorization header to the upstream', async () => {
    client.request = jest.fn(async () => ({ status: 200, data: {} }));
    await request(app).get('/v1/models').set('Authorization', 'Bearer token').expect(200);
    expect(client.request.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer token' });
  });
});

describe('registry routes', () => {
  test('POST /api/push streams push progress', async () => {
    await request(app).post('/api/push').send({ model: 'my-llama' }).expect(200);
    expect(streamMock.mock.calls[0][1]).toMatchObject({
      path: '/api/push',
      data: { model: 'my-llama', stream: true },
    });
  });

  test('POST /api/blobs rejects an invalid digest', async () => {
    await request(app)
      .post('/api/blobs/not-a-digest')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('data'))
      .expect(400);
  });

  test('POST /api/blobs uploads binary payloads', async () => {
    const digest = `sha256:${'a'.repeat(64)}`;
    const res = await request(app)
      .post(`/api/blobs/${digest}`)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('blob'))
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(client.request).toHaveBeenCalledWith(
      `/api/blobs/${digest}`,
      expect.objectContaining({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream' } }),
    );
  });
});

describe('cloud routes', () => {
  test('POST /api/web_search requires OLLAMA_API_KEY', async () => {
    delete process.env.OLLAMA_API_KEY;
    const res = await request(app)
      .post('/api/web_search')
      .send({ query: 'ollama' })
      .expect(503);
    expect(res.body.message).toContain('OLLAMA_API_KEY');
  });

  test('POST /api/web_fetch validates its URL before requiring a key', async () => {
    delete process.env.OLLAMA_API_KEY;
    await request(app).post('/api/web_fetch').send({}).expect(400);
  });
});

describe('stats and settings', () => {
  test('GET /api/stats aggregates models and running models', async () => {
    const res = await request(app).get('/api/stats').expect(200);
    expect(res.body).toMatchObject({
      models: 2,
      running: 1,
      endpoints: 2,
      totalBytes: 300,
      vramBytes: 100,
    });
    expect(res.body.endpoint).toBe('http://localhost:11434');
  });

  test('settings can be read and updated', async () => {
    const initial = await request(app).get('/api/settings').expect(200);
    expect(initial.body).toHaveProperty('pollIntervalMs');

    const updated = await request(app)
      .put('/api/settings')
      .send({ pollIntervalMs: 10000, defaultThink: 'false' })
      .expect(200);
    expect(updated.body).toMatchObject({ pollIntervalMs: 10000, defaultThink: 'false' });

    const reread = await request(app).get('/api/settings').expect(200);
    expect(reread.body.pollIntervalMs).toBe(10000);
  });

  test('settings validate input', async () => {
    await request(app).put('/api/settings').send({ pollIntervalMs: 1 }).expect(400);
  });
});

describe('api key auth', () => {
  const originalKey = process.env.API_KEY;

  afterEach(() => {
    if (originalKey === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = originalKey;
  });

  test('requires a matching x-api-key when configured', async () => {
    process.env.API_KEY = 'secret-key';
    await request(app).get('/api/endpoints').expect(401);
    await request(app).get('/api/endpoints').set('x-api-key', 'wrong').expect(401);
    await request(app).get('/api/endpoints').set('x-api-key', 'secret-key').expect(200);
    await request(app).get('/v1/models').expect(401);
    await request(app).get('/v1/models').set('x-api-key', 'secret-key').expect(200);
  });
});
