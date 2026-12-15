import express from "express";
import { createMcpHandler, type McpServerFactory } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  hostHeaderValidation,
  localhostHostValidation,
  localhostOriginValidation,
  originValidation,
  toNodeHandler
} from "@modelcontextprotocol/node";
import { PORT } from "../config/server-config.js";
import fs from 'fs';

// Create a logger that won't interfere with stdio transport
export const logger = {
  _stdioMode: process.env.TRANSPORT === 'stdio',
  _logFile: process.env.LOG_FILE || './mcp-server.log',

  _writeToFile(message: string) {
    try {
      fs.appendFileSync(this._logFile, `${new Date().toISOString()} - ${message}\n`);
    } catch (err) {
      process.stderr.write(`${message}\n`);
    }
  },

  log: (message: string) => {
    if (logger._stdioMode) {
      logger._writeToFile(`[LOG] ${message}`);
    } else {
      console.log(message);
    }
  },

  info: (message: string) => {
    if (logger._stdioMode) {
      logger._writeToFile(`[INFO] ${message}`);
    } else {
      console.log(message);
    }
  },

  warn: (message: string) => {
    if (logger._stdioMode) {
      logger._writeToFile(`[WARN] ${message}`);
    } else {
      console.warn(message);
    }
  },

  error: (message: string, error?: unknown) => {
    let errorMsg = message;
    if (error instanceof Error) {
      errorMsg += ` ${error.stack || error.message}`;
    } else if (error !== undefined) {
      errorMsg += ` ${String(error)}`;
    }

    if (logger._stdioMode) {
      logger._writeToFile(`[ERROR] ${errorMsg}`);
    } else {
      console.error(errorMsg);
    }
  }
};

function parseAllowList(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  const entries = value.split(',').map((entry) => entry.trim()).filter(Boolean);
  return entries.length > 0 ? entries : undefined;
}

/**
 * Setup stdio transport for command line usage.
 * `serveStdio` owns the era decision: modern 2026-07-28 clients are served
 * directly, while legacy 2025-era clients keep working through the same factory.
 */
export async function setupStdioTransport(factory: McpServerFactory): Promise<void> {
  try {
    serveStdio(factory, {
      onerror: (error) => logger.error("MCP stdio error:", error)
    });
    logger.info("Open Food Facts MCP Server started with stdio transport");
  } catch (error) {
    logger.error("Error starting MCP server with stdio transport:", error);
    process.exit(1);
  }
}

/**
 * Setup HTTP transport using `createMcpHandler` for the 2026-07-28 protocol,
 * with the default stateless fallback for 2025-era clients.
 * @param factory Creates a fresh MCP server per request
 * @param app Express application
 */
export function setupHttpTransport(factory: McpServerFactory, app: express.Application): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const mcpHandler = createMcpHandler(factory, {
        onerror: (error) => logger.error("MCP HTTP error:", error)
      });
      const nodeHandler = toNodeHandler(mcpHandler, {
        onerror: (error) => logger.error("MCP HTTP adapter error:", error)
      });

      // Host/Origin validation protects local HTTP endpoints from DNS rebinding.
      // Deployments can supply explicit allowlists, or `*` to disable checks.
      const allowedHosts = parseAllowList(process.env.MCP_ALLOWED_HOSTS);
      const allowedOrigins = parseAllowList(process.env.MCP_ALLOWED_ORIGINS);
      const skipHostValidation = allowedHosts?.includes('*') ?? false;
      const skipOriginValidation = allowedOrigins?.includes('*') ?? false;
      const validateHost = skipHostValidation
        ? undefined
        : allowedHosts
          ? hostHeaderValidation(allowedHosts)
          : localhostHostValidation();
      const validateOrigin = skipOriginValidation
        ? undefined
        : allowedOrigins
          ? originValidation(allowedOrigins)
          : localhostOriginValidation();

      app.all("/mcp", async (req, res) => {
        if (validateHost && !validateHost(req, res)) return;
        if (validateOrigin && !validateOrigin(req, res)) return;
        await nodeHandler(req, res);
      });

      app.get('/', (_, res) => {
        res.send('Open Food Facts MCP Server is running');
      });

      app.get('/health', (_, res) => {
        res.json({ status: 'UP', version: '1.0.0' });
      });

      app.listen(PORT, () => {
        logger.info(`Open Food Facts MCP Server running on HTTP port ${PORT}`);
        logger.info(`Use MCP endpoint at http://localhost:${PORT}/mcp`);
        resolve();
      });
    } catch (error) {
      reject(error);
    }
  });
}
