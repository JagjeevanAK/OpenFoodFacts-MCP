/**
 * MCP Sampling Service
 *
 * Provides AI completion capabilities via connected LLM clients.
 * Used for product analysis, comparisons, and recipe suggestions.
 *
 * On protocol revision 2026-07-28, server-initiated requests no longer
 * exist. Sampling is requested through multi round-trip requests returned
 * as `input_required` results from the tool handler. The SDK's legacy shim
 * fulfils the same handler shape with `sampling/createMessage` for 2025-era
 * clients.
 */

import {
  CLIENT_CAPABILITIES_META_KEY,
  ClientCapabilities,
  CreateMessageRequestParams,
  CreateMessageResult,
  CreateMessageResultWithTools,
  InputRequiredResult,
  McpServer,
  ServerContext,
  inputRequired,
  inputResponse
} from "@modelcontextprotocol/server";

export type SamplingResult = CreateMessageResult | CreateMessageResultWithTools;

export interface SamplingRequest {
  messages: CreateMessageRequestParams["messages"];
  modelPreferences?: CreateMessageRequestParams["modelPreferences"];
  systemPrompt?: string;
  temperature?: number;
  maxTokens: number;
  stopSequences?: string[];
  metadata?: CreateMessageRequestParams["metadata"];
}

export const SAMPLING_INPUT_KEY = "sampling";

function toCreateMessageParams(request: SamplingRequest): CreateMessageRequestParams {
  const params: CreateMessageRequestParams = {
    messages: request.messages,
    maxTokens: request.maxTokens
  };

  if (request.modelPreferences !== undefined) params.modelPreferences = request.modelPreferences;
  if (request.systemPrompt !== undefined) params.systemPrompt = request.systemPrompt;
  if (request.temperature !== undefined) params.temperature = request.temperature;
  if (request.stopSequences !== undefined) params.stopSequences = request.stopSequences;
  if (request.metadata !== undefined) params.metadata = request.metadata;

  return params;
}

/**
 * Build the multi round-trip result asking the client for a sampling response.
 */
export function requestSampling(request: SamplingRequest): InputRequiredResult {
  return inputRequired({
    inputRequests: {
      [SAMPLING_INPUT_KEY]: inputRequired.createMessage(toCreateMessageParams(request))
    }
  });
}

/**
 * Check whether the client declared sampling support for this request.
 * Modern requests carry capabilities in the per-request envelope; legacy
 * 2025-era connections carry them from the `initialize` handshake.
 */
export function canRequestSampling(ctx: ServerContext, server: McpServer): boolean {
  const envelopeCapabilities = (ctx.mcpReq.envelope as Record<string, unknown> | undefined)?.[
    CLIENT_CAPABILITIES_META_KEY
  ] as ClientCapabilities | undefined;
  const capabilities = envelopeCapabilities ?? server.server.getClientCapabilities();
  return capabilities?.sampling !== undefined;
}

/**
 * Read the sampling response from a retried request's `inputResponses`.
 */
export function getSamplingResponse(ctx: ServerContext): SamplingResult | undefined {
  const response = inputResponse(ctx.mcpReq.inputResponses, SAMPLING_INPUT_KEY);
  return response.kind === "sampling" ? response.result : undefined;
}

/**
 * Extract text from a sampling response
 */
export function getResponseText(response: SamplingResult): string {
  const content: unknown = response.content;
  const blocks = Array.isArray(content) ? content : [content];

  return blocks
    .map((block) => {
      if (
        block &&
        typeof block === "object" &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string"
      ) {
        return (block as { text: string }).text;
      }
      return "";
    })
    .filter((text) => text.length > 0)
    .join("\n");
}

/**
 * Creates a recipe suggestion request for a product
 */
export function createRecipeSuggestionRequest(productData: any): SamplingRequest {
  const productName = productData.name || productData.product_name || "this product";
  const category = productData.categories || "food item";
  const ingredients = productData.ingredients || productData.ingredients_text || "";
  const nutrition = productData.nutritionFacts || {};
  const nutriments = productData.nutriments || {};
  const energy = nutrition.energy ?? nutriments["energy-kcal_100g"] ?? "unknown";
  const fat = nutrition.fat ?? nutriments.fat_100g ?? "unknown";
  const proteins = nutrition.proteins ?? nutriments.proteins_100g ?? "unknown";
  const carbs = nutrition.carbohydrates ?? nutriments.carbohydrates_100g ?? "unknown";
  const allergens = productData.allergens || "";
  const brands = productData.brands || "";

  return {
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `Generate recipe suggestions for ${productName} (${brands}). ` +
            `Nutritional profile: Energy ${energy} kcal, ` +
            `Fat ${fat}g, ` +
            `Proteins ${proteins}g, ` +
            `Carbs ${carbs}g.\n\n` +
            `Category: ${category}\nIngredients: ${ingredients}\nAllergens: ${allergens}`
        }
      }
    ],
    modelPreferences: {
      hints: [{ name: "claude-3" }, { name: "gpt-4o" }],
      intelligencePriority: 0.8,
      speedPriority: 0.5
    },
    systemPrompt: `You are a creative culinary nutritionist. Generate 4 recipe suggestions:
1. LOW-CALORIE: Light meal focusing on weight management
2. PROTEIN-RICH: Recipe for fitness enthusiasts  
3. QUICK & EASY: Minimal prep and cooking time
4. FAMILY-FRIENDLY: Balanced meal for all ages

For each recipe, provide:
- Recipe name
- Ingredient list with measurements
- Brief preparation steps
- Approximate nutrition per serving
- Health benefit highlight`,
    temperature: 0.7,
    maxTokens: 3500
  };
}
