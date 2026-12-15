import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockServer = vi.hoisted(() => ({
  registerResource: vi.fn(),
  registerTool: vi.fn(),
  registerPrompt: vi.fn(),
  connect: vi.fn().mockResolvedValue(undefined),
  server: { request: vi.fn() }
}));

vi.mock('@modelcontextprotocol/server', () => ({
  McpServer: vi.fn(function MockMcpServer() {
    return mockServer;
  })
}));

vi.mock('../src/transport/transports.js', () => ({
  setupStdioTransport: vi.fn().mockResolvedValue(undefined),
  setupHttpTransport: vi.fn().mockResolvedValue(undefined),
  logger: { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

vi.mock('../src/tools/index.js', () => ({
  registerTools: vi.fn()
}));

vi.mock('../src/resources/static-resources.js', () => ({
  handleStaticResource: vi.fn().mockReturnValue({ contents: [] })
}));

vi.mock('express', () => ({
  default: vi.fn(() => ({ use: vi.fn(), all: vi.fn(), get: vi.fn(), post: vi.fn(), listen: vi.fn() }))
}));

// Import after mocks
import { createServer, startServer } from '../src/server';
import { setupStdioTransport, setupHttpTransport } from '../src/transport/transports.js';
import { registerTools } from '../src/tools/index.js';

describe('Server', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.TRANSPORT;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('should create a fresh server from the factory', () => {
    const server = createServer();
    expect(server).toBeDefined();
    expect(registerTools).toHaveBeenCalled();
  });

  it('should register resources', () => {
    createServer();
    expect(mockServer.registerResource).toHaveBeenCalledTimes(6);
  });

  it('should register prompts', () => {
    createServer();
    expect(mockServer.registerPrompt).toHaveBeenCalledTimes(5);
  });

  it('should use stdio transport when TRANSPORT=stdio', async () => {
    process.env.TRANSPORT = 'stdio';
    await startServer();
    expect(setupStdioTransport).toHaveBeenCalledWith(createServer);
  });

  it('should use HTTP transport by default', async () => {
    await startServer();
    expect(setupHttpTransport).toHaveBeenCalledWith(createServer, expect.any(Object));
  });
});
