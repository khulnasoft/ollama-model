process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
process.env.OLLAMA_ENDPOINTS = process.env.OLLAMA_ENDPOINTS || 'http://localhost:11434';
delete process.env.API_KEY;
