import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  serveStdio: vi.fn(),
  createMcpHandler: vi.fn(() => ({ fetch: vi.fn(), close: vi.fn() })),
  toNodeHandler: vi.fn(() => vi.fn().mockResolvedValue(undefined)),
  localhostHostValidation: vi.fn(() => vi.fn(() => true)),
  localhostOriginValidation: vi.fn(() => vi.fn(() => true)),
  hostHeaderValidation: vi.fn(() => vi.fn(() => true)),
  originValidation: vi.fn(() => vi.fn(() => true))
}));

vi.mock('@modelcontextprotocol/server', () => ({
  createMcpHandler: mocks.createMcpHandler
}));

vi.mock('@modelcontextprotocol/server/stdio', () => ({
  serveStdio: mocks.serveStdio
}));

vi.mock('@modelcontextprotocol/node', () => ({
  toNodeHandler: mocks.toNodeHandler,
  hostHeaderValidation: mocks.hostHeaderValidation,
  localhostHostValidation: mocks.localhostHostValidation,
  localhostOriginValidation: mocks.localhostOriginValidation,
  originValidation: mocks.originValidation
}));

import { setupStdioTransport, setupHttpTransport, logger } from '../../src/transport/transports';

describe('Transport Setup', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.MCP_ALLOWED_HOSTS;
    delete process.env.MCP_ALLOWED_ORIGINS;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('logger', () => {
    it('should have log, info, warn, error methods', () => {
      expect(logger).toHaveProperty('log');
      expect(logger).toHaveProperty('info');
      expect(logger).toHaveProperty('warn');
      expect(logger).toHaveProperty('error');
    });
  });

  describe('setupStdioTransport', () => {
    it('should serve stdio from the server factory', async () => {
      const factory = vi.fn();

      await setupStdioTransport(factory);

      expect(mocks.serveStdio).toHaveBeenCalledWith(factory, expect.objectContaining({ onerror: expect.any(Function) }));
    });
  });

  describe('setupHttpTransport', () => {
    const createMockApp = () => ({
      use: vi.fn(),
      all: vi.fn(),
      post: vi.fn(),
      get: vi.fn((path, handler) => { handler; }),
      listen: vi.fn((port, callback) => { callback?.(); return { close: vi.fn() }; })
    });

    it('should set up express app with MCP endpoint', async () => {
      const factory = vi.fn();
      const mockApp = createMockApp();

      await setupHttpTransport(factory, mockApp as any);

      expect(mocks.createMcpHandler).toHaveBeenCalledWith(factory, expect.objectContaining({ onerror: expect.any(Function) }));
      expect(mocks.toNodeHandler).toHaveBeenCalled();
      expect(mockApp.all).toHaveBeenCalledWith('/mcp', expect.any(Function));
      expect(mockApp.get).toHaveBeenCalledWith('/', expect.any(Function));
      expect(mockApp.get).toHaveBeenCalledWith('/health', expect.any(Function));
      expect(mockApp.listen).toHaveBeenCalled();
    });

    it('should route MCP requests to the Node handler', async () => {
      const factory = vi.fn();
      const nodeHandler = vi.fn().mockResolvedValue(undefined);
      mocks.toNodeHandler.mockReturnValueOnce(nodeHandler);
      let mcpHandler: any;

      const mockApp = createMockApp();
      mockApp.all = vi.fn((path, handler) => { if (path === '/mcp') mcpHandler = handler; });

      await setupHttpTransport(factory, mockApp as any);

      const req = { headers: {} };
      const res = {};
      await mcpHandler(req, res);

      expect(nodeHandler).toHaveBeenCalledWith(req, res);
    });

    it('should return UP status on health check', async () => {
      const factory = vi.fn();
      let healthHandler: any;

      const mockApp = createMockApp();
      mockApp.get = vi.fn((path, handler) => { if (path === '/health') healthHandler = handler; });

      await setupHttpTransport(factory, mockApp as any);

      const mockRes = { json: vi.fn() };
      healthHandler({}, mockRes);

      expect(mockRes.json).toHaveBeenCalledWith({ status: 'UP', version: '1.0.0' });
    });

    it('should skip host and origin validation when allowlists are *', async () => {
      process.env.MCP_ALLOWED_HOSTS = '*';
      process.env.MCP_ALLOWED_ORIGINS = '*';
      let mcpHandler: any;

      const mockApp = createMockApp();
      mockApp.all = vi.fn((path, handler) => { if (path === '/mcp') mcpHandler = handler; });
      const nodeHandler = vi.fn().mockResolvedValue(undefined);
      mocks.toNodeHandler.mockReturnValueOnce(nodeHandler);

      await setupHttpTransport(vi.fn(), mockApp as any);
      const req = { headers: {} };
      const res = {};
      await mcpHandler(req, res);

      expect(nodeHandler).toHaveBeenCalledWith(req, res);
      expect(mocks.localhostHostValidation).not.toHaveBeenCalled();
      expect(mocks.localhostOriginValidation).not.toHaveBeenCalled();
      expect(mocks.hostHeaderValidation).not.toHaveBeenCalled();
      expect(mocks.originValidation).not.toHaveBeenCalled();
    });
  });
});
