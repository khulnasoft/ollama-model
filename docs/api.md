# Ollama Model API Documentation

This document outlines the REST API endpoints exposed by the Ollama Model application.

## Base URL

By default, the server runs on `http://localhost:3000`

## Environment Configuration

- `OLLAMA_ENDPOINTS`: Comma-separated list of Ollama endpoints (default: 'http://localhost:11434')

## Endpoints

### Get Available Ollama Endpoints

```http
GET /api/endpoints
```

Returns a list of configured Ollama endpoints.

**Response**
```json
[
  "http://localhost:11434",
  "http://other-endpoint:11434"
]
```

### Set Active Ollama Endpoint

```http
POST /api/set-endpoint
```

Sets and validates the active Ollama endpoint.

**Request Body**
```json
{
  "endpoint": "http://localhost:11434"
}
```

**Response**
```json
{
  "success": true,
  "message": "Endpoint set successfully"
}
```

**Error Response** (500)
```json
{
  "success": false,
  "message": "Failed to connect to Ollama endpoint",
  "error": "error message"
}
```

### Get Running Models

```http
GET /api/ps
```

Returns a list of currently running Ollama models.

**Response**
```json
{
  // Response format matches Ollama's /api/ps endpoint
}
```

**Error Response** (500)
```json
{
  "success": false,
  "message": "Failed to fetch running models",
  "error": "error message"
}
```

### Get Available Models

```http
GET /api/models
```

Returns a list of available models with their details.

**Response**
```json
[
  {
    "name": "model-name",
    "size": 12345678,
    "details": {
      "parent_model": "base-model",
      "format": "gguf",
      "family": "llama",
      "families": ["llama", "llama2"],
      "parameter_size": "7B",
      "quantization_level": "Q4_K_M"
    }
  }
]
```

**Error Response** (500)
```json
{
  "success": false,
  "message": "Failed to fetch models",
  "error": "error message"
}
```

### Delete Models

```http
DELETE /api/models
```

Deletes one or more models from Ollama.

**Request Body**
```json
{
  "models": ["model1", "model2"]
}
```

**Success Response**
```json
{
  "success": true,
  "message": "Models deleted successfully"
}
```

**Error Response** (500)
```json
{
  "success": false,
  "message": "Failed to delete models: model1, model2",
}
```

### Pull Model

```http
POST /api/pull
```

Pulls a new model from Ollama. Returns a streaming response with progress updates.

**Request Body**
```json
{
  "model": "model-name"
}
```

**Streaming Response Format**
```json
{"status": "downloading", "completed": 1234, "total": 5678}
{"status": "verifying digest"}
{"status": "writing manifest"}
```

**Error Response** (400)
```json
{
  "success": false,
  "message": "Model name is required"
}
```

### Update Model

```http
POST /api/update-model
```

Updates an existing model. Returns a streaming response with progress updates.

**Request Body**
```json
{
  "modelName": "model-name"
}
```

**Streaming Response Format**
```json
{"status": "downloading", "completed": 1234, "total": 5678}
{"status": "verifying digest"}
{"status": "writing manifest"}
```

**Error Response** (400)
```json
{
  "success": false,
  "message": "Model name is required"
}
```

### Inspect a Model

```http
GET /api/models/{name}
```

Returns the complete Ollama `/api/show` payload (modelfile, template, parameters,
capabilities, and `thinking` controls when the model advertises them).

**Response** (200)
```json
{
  "modelfile": "FROM llama2",
  "details": { "family": "llama", "format": "gguf", "parameter_size": "7B" }
}
```

### Aggregate Models From All Endpoints

```http
GET /api/models?all=true
```

Queries every configured endpoint and returns the union of installed models. Each
model carries an extra `endpoint` field identifying where it is installed. Failed
endpoints are skipped and logged; if every endpoint fails, the request returns 502.

### Endpoint Health

```http
GET /api/endpoints?health=true
```

Adds `status: "online" | "offline"` to each endpoint after probing `/api/tags`.

### Chat

```http
POST /api/chat
```

Streams a chat completion from the active model. Proxies Ollama's `/api/chat`, so
`think`, `options`, `format`, and `keep_alive` are forwarded when supplied.

**Request Body**
```json
{
  "model": "llama2:latest",
  "messages": [{ "role": "user", "content": "Hello" }],
  "think": false,
  "stream": true,
  "options": { "temperature": 0.2 }
}
```

**Streaming Response** (NDJSON; `message.thinking` and `message.content` are separate)
```json
{"model":"llama2:latest","message":{"role":"assistant","content":"Hi","thinking":""},"done":false}
{"model":"llama2:latest","message":{"role":"assistant","content":""},"done":true}
```

### Load a Model

```http
POST /api/run
```

**Request Body**
```json
{ "model": "llama2:latest", "keep_alive": "5m" }
```

Loads the model by issuing a short `/api/generate` request. Responds 200 with
`{ "success": true, "model": "..." }`.

### Unload a Model

```http
POST /api/stop
```

**Request Body**
```json
{ "model": "llama2:latest" }
```

Unloads the model with `DELETE /api/ps`. Responds 200 with
`{ "success": true, "model": "..." }`.

### Generated OpenAPI Spec

```http
GET /swagger.json
```

Served from the route annotations in `src/routes/*.js`; Swagger UI is available at
`/api-docs` and the static docs page at `/swagger.html`.

### Create a Model

```http
POST /api/create
```

Creates a new model by copying a base model or by supplying a full Modelfile.
Returns an NDJSON stream of progress events.

**Request Body** (either `from` or `modelfile` is required)
```json
{
  "model": "my-assistant:latest",
  "from": "llama2:latest",
  "system": "You are a helpful assistant."
}
```

Optional fields: `modelfile`, `template`, `parameters`, `license`, `messages`.

### Generate Embeddings

```http
POST /api/embed
```

**Request Body**
```json
{ "model": "nomic-embed-text", "input": ["hello", "world"] }
```

**Response** (200)
```json
{ "model": "nomic-embed-text", "embeddings": [[0.1, 0.2], [0.3, 0.4]] }
```

### OpenAI-Compatible Pass-Through

```http
GET|POST /v1/{path}
```

Forwards any `/v1/*` request (for example `/v1/models`,
`/v1/chat/completions`, `/v1/responses`, `/v1/embeddings`) to the active
endpoint's OpenAI-compatible API. Method, query string, JSON body and
`Authorization` header are forwarded. Requests with `"stream": true` are
returned as `text/event-stream`.

When `API_KEY` is configured, the same `x-api-key` header is required on `/v1/*`.

### Endpoint Safety

`POST /api/set-endpoint` rejects non-HTTP(S) URLs, embedded credentials, private
or loopback IP literals, hostnames resolving to private addresses, and any
hostname other than those already configured when DNS resolution fails.
Configured endpoints in `OLLAMA_ENDPOINTS` remain selectable.

### Push a Model

```http
POST /api/push
```

**Request Body**
```json
{ "model": "my-llama:latest", "insecure": false }
```

Streams push progress as NDJSON to the configured registry.

### Upload a Blob

```http
POST /api/blobs/{digest}
```

Uploads raw bytes (binary body, `application/octet-stream`) for a SHA-256 digest
in the form `sha256:<64 hex chars>`. A successful upload returns 201 from Ollama
and `{ "success": true, "digest": "..." }` from this API.

### Web Search and Fetch (Cloud)

```http
POST /api/web_search
POST /api/web_fetch
```

Require `OLLAMA_API_KEY` in the environment; otherwise return 503. The key is
sent as a bearer token to `https://ollama.com/api/*`.

```json
{ "query": "ollama news", "max_results": 5 }
{ "url": "https://example.com" }
```

Unsafe URLs (non-HTTP(S), private/loopback targets) are rejected locally.

### Dashboard Stats and Settings

```http
GET /api/stats
GET /api/settings
PUT /api/settings
```

`/api/stats` returns model count, running count, aggregate storage/VRAM bytes,
endpoint count, active endpoint, and server uptime. Settings are process-local
(not persisted): `pollIntervalMs` (1000–600000), `defaultThink`
(`default|true|false`), and `showAllEndpoints` (boolean).

## Error Handling

All endpoints follow a consistent error response format:

```json
{
  "success": false,
  "message": "Human readable error message",
  "error": "Detailed error information (optional)"
}
```

## Streaming Responses

For endpoints that return streaming responses (pull and update-model):

1. The response is chunked and each chunk contains a JSON object
2. Each JSON object has a `status` field indicating the current operation
3. For download progress, the response includes `completed` and `total` bytes
4. The stream ends when the operation is complete or an error occurs
5. Error responses in streams include `status: "error"` and an `error` message
