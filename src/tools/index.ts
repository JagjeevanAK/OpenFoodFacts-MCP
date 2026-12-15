import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { searchProducts, getProductByBarcode } from "./product-search.js";
import { requestSampling, getSamplingResponse, canRequestSampling, createRecipeSuggestionRequest, getResponseText } from "../sampling/sampling-service.js";
import { logger } from '../transport/transports.js';
import { registerCategoryTools } from './category-tools.js';
import { registerNutritionTools } from './nutrition-tools.js';
import { registerInsightsTools } from './insights-tools.js';
import { registerPriceTools } from './price-tools.js';
export * from './types.js';
export * from './helpers.js';

/**
 * Flexible product lookup - accepts either barcode or product name.
 * If barcode provided, fetches directly. Otherwise, searches by name
 * and retrieves the first matching product's full details.
 */
async function findProduct(nameOrBarcode: string): Promise<any> {
  if (!nameOrBarcode?.trim()) return null;

  const query = nameOrBarcode.trim();
  const isBarcode = /^\d+$/.test(query);

  if (isBarcode) {
    try {
      const product = await getProductByBarcode(query);
      if (product) return { product };
    } catch (error) {
      logger.error(`Barcode lookup failed: ${error}`);
    }
  }

  try {
    const results = await searchProducts(query, 1, 1);
    const barcode = results?.products?.[0]?.barcode;
    if (barcode) {
      const product = await getProductByBarcode(barcode);
      return { product };
    }
  } catch (error) {
    logger.error(`Search failed: ${error}`);
  }

  return null;
}

function getProductName(p: any): string {
  return p.name || p.product_name || "Product";
}

function getProductNutriScore(p: any): string {
  return p.nutriScore || p.nutriscore_grade || "unknown";
}

function getProductIngredients(p: any): string {
  return p.ingredients || p.ingredients_text || "unknown";
}

// Schema definitions for core tools
const searchSchema = z.object({ query: z.string(), page: z.number().default(1), pageSize: z.number().default(10) });
const barcodeSchema = z.object({ barcode: z.string() });
const productSchema = z.object({ nameOrBarcode: z.string() });
const compareSchema = z.object({ nameOrBarcode1: z.string(), nameOrBarcode2: z.string() });

/**
 * Register all MCP tools with the server
 */
export function registerTools(server: McpServer): void {

  server.registerTool('searchProducts', {
    description: 'Search products by name, brand, or category',
    inputSchema: searchSchema
  }, async ({ query, page, pageSize }) => {
    try {
      const results = await searchProducts(query, page ?? 1, pageSize ?? 10);
      return { content: [{ type: 'text' as const, text: JSON.stringify(results) }] };
    } catch (error: any) {
      return { content: [{ type: 'text' as const, text: `Error: ${error.message}` }], isError: true };
    }
  });

  server.registerTool('getProductByBarcode', {
    description: 'Get product details by barcode (EAN/UPC)',
    inputSchema: barcodeSchema
  }, async ({ barcode }) => {
    try {
      const product = await getProductByBarcode(barcode);
      return { content: [{ type: 'text' as const, text: JSON.stringify(product) }] };
    } catch (error: any) {
      return { content: [{ type: 'text' as const, text: `Error: ${error.message}` }], isError: true };
    }
  });

  /**
   * AI-powered analysis via MCP sampling.
   * Sends product data to connected LLM for nutritional insights.
   * Falls back to basic info if sampling unavailable.
   */
  server.registerTool('analyzeProduct', {
    description: 'Get AI nutritional analysis of a product',
    inputSchema: productSchema
  }, async ({ nameOrBarcode }, ctx) => {
    if (!nameOrBarcode?.trim()) {
      return { content: [{ type: 'text' as const, text: 'Provide a product name or barcode.' }], isError: true };
    }

    const productData = await findProduct(nameOrBarcode);
    if (!productData?.product) {
      return { content: [{ type: 'text' as const, text: `"${nameOrBarcode}" not found. Try searchProducts first.` }], isError: true };
    }

    const p = productData.product;
    const res = getSamplingResponse(ctx);
    if (!res) {
      if (ctx.mcpReq.inputResponses === undefined && canRequestSampling(ctx, server)) {
        return requestSampling({
          messages: [{ role: "user", content: { type: "text", text: `Analyze:\n\n${JSON.stringify(p, null, 2)}` } }],
          systemPrompt: "Nutritional expert. Provide: 1) Overview 2) Nutrition 3) Ingredients 4) Allergens 5) Health 6) Recommendations",
          modelPreferences: { hints: [{ name: "claude-3" }], intelligencePriority: 0.9 },
          temperature: 0.3,
          maxTokens: 1500
        });
      }
      return { content: [{ type: 'text' as const, text: `# ${getProductName(p)}\nBrand: ${p.brands || "Unknown"}\nNutri-Score: ${getProductNutriScore(p)}\nIngredients: ${getProductIngredients(p)}` }] };
    }

    const header = `# ${getProductName(p)} (${p.brands || "Unknown"})\n`;
    return { content: [{ type: 'text' as const, text: header + getResponseText(res) }] };
  });

  /**
   * AI-powered comparison via MCP sampling.
   * Fetches both products in parallel, then requests comparative analysis.
   */
  server.registerTool('compareProducts', {
    description: 'Compare two products using AI',
    inputSchema: compareSchema
  }, async ({ nameOrBarcode1, nameOrBarcode2 }, ctx) => {
    if (!nameOrBarcode1?.trim() || !nameOrBarcode2?.trim()) {
      return { content: [{ type: 'text' as const, text: 'Provide both products.' }], isError: true };
    }

    const [d1, d2] = await Promise.all([findProduct(nameOrBarcode1), findProduct(nameOrBarcode2)]);
    if (!d1?.product) return { content: [{ type: 'text' as const, text: `"${nameOrBarcode1}" not found.` }], isError: true };
    if (!d2?.product) return { content: [{ type: 'text' as const, text: `"${nameOrBarcode2}" not found.` }], isError: true };

    const res = getSamplingResponse(ctx);
    if (!res) {
      if (ctx.mcpReq.inputResponses === undefined && canRequestSampling(ctx, server)) {
        return requestSampling({
          messages: [{ role: "user", content: { type: "text", text: `Compare:\n\n1:\n${JSON.stringify(d1.product)}\n\n2:\n${JSON.stringify(d2.product)}` } }],
          systemPrompt: "Compare: 1) Overview 2) Nutrition 3) Ingredients 4) Health 5) Recommendation",
          modelPreferences: { hints: [{ name: "claude-3" }], intelligencePriority: 0.9 },
          temperature: 0.2,
          maxTokens: 2000
        });
      }
      return { content: [{ type: 'text' as const, text: `# ${getProductName(d1.product)} vs ${getProductName(d2.product)}\nNutri-Score: ${getProductNutriScore(d1.product)} vs ${getProductNutriScore(d2.product)}` }] };
    }

    return { content: [{ type: 'text' as const, text: `# ${getProductName(d1.product)} vs ${getProductName(d2.product)}\n\n${getResponseText(res)}` }] };
  });

  /**
   * AI-powered recipe generation via MCP sampling.
   */
  server.registerTool('suggestRecipes', {
    description: 'Get AI recipe suggestions using a product',
    inputSchema: productSchema
  }, async ({ nameOrBarcode }, ctx) => {
    if (!nameOrBarcode?.trim()) {
      return { content: [{ type: 'text' as const, text: 'Provide a product.' }], isError: true };
    }

    const productData = await findProduct(nameOrBarcode);
    if (!productData?.product) {
      return { content: [{ type: 'text' as const, text: `"${nameOrBarcode}" not found.` }], isError: true };
    }

    const res = getSamplingResponse(ctx);
    if (!res) {
      if (ctx.mcpReq.inputResponses === undefined && canRequestSampling(ctx, server)) {
        return requestSampling(createRecipeSuggestionRequest(productData.product));
      }
      return { content: [{ type: 'text' as const, text: 'Recipe generation failed: sampling was declined or unavailable.' }], isError: true };
    }

    return { content: [{ type: 'text' as const, text: `# Recipes using ${getProductName(productData.product)}\n\n${getResponseText(res)}` }] };
  });

  logger.info("Core OpenFoodFacts tools registered");

  registerCategoryTools(server);

  registerNutritionTools(server);

  registerInsightsTools(server);

  registerPriceTools(server);

  logger.info("All OpenFoodFacts MCP tools registered successfully");
}
