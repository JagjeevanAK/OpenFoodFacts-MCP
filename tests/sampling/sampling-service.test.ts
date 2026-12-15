import { describe, it, expect } from 'vitest';
import {
  requestSampling,
  getSamplingResponse,
  canRequestSampling,
  getResponseText,
  createRecipeSuggestionRequest,
  SAMPLING_INPUT_KEY
} from '../../src/sampling/sampling-service';

describe('Sampling Service', () => {
  it('builds a multi round-trip sampling input request', () => {
    const result = requestSampling({
      messages: [{ role: 'user', content: { type: 'text', text: 'Analyze this' } }],
      systemPrompt: 'Be concise',
      temperature: 0.2,
      maxTokens: 200
    });

    expect(result.resultType).toBe('input_required');
    expect(result.inputRequests[SAMPLING_INPUT_KEY]).toEqual({
      method: 'sampling/createMessage',
      params: {
        messages: [{ role: 'user', content: { type: 'text', text: 'Analyze this' } }],
        systemPrompt: 'Be concise',
        temperature: 0.2,
        maxTokens: 200
      }
    });
  });

  it('reads the sampling response from retried inputResponses', () => {
    const samplingResult = {
      model: 'test-model',
      role: 'assistant' as const,
      content: { type: 'text' as const, text: 'Looks good' }
    };
    const ctx = {
      mcpReq: {
        inputResponses: {
          [SAMPLING_INPUT_KEY]: samplingResult
        }
      }
    } as any;

    expect(getSamplingResponse(ctx)).toEqual(samplingResult);
  });

  it('returns undefined when no sampling response is present', () => {
    expect(getSamplingResponse({ mcpReq: {} } as any)).toBeUndefined();
  });

  it('detects sampling capability from the modern request envelope', () => {
    const ctx = {
      mcpReq: {
        envelope: {
          'io.modelcontextprotocol/clientCapabilities': { sampling: {} }
        }
      }
    } as any;
    const server = {
      server: { getClientCapabilities: () => ({}) }
    } as any;

    expect(canRequestSampling(ctx, server)).toBe(true);
  });

  it('detects sampling capability from legacy initialize state', () => {
    const ctx = { mcpReq: {} } as any;
    const server = {
      server: { getClientCapabilities: () => ({ sampling: {} }) }
    } as any;

    expect(canRequestSampling(ctx, server)).toBe(true);
  });

  it('reports no sampling capability when the client did not declare it', () => {
    const ctx = { mcpReq: {} } as any;
    const server = {
      server: { getClientCapabilities: () => ({}) }
    } as any;

    expect(canRequestSampling(ctx, server)).toBe(false);
  });

  it('extracts text from sampling content blocks', () => {
    expect(getResponseText({
      model: 'test-model',
      role: 'assistant',
      content: {
        type: 'text',
        text: 'First'
      }
    })).toBe('First');

    expect(getResponseText({
      model: 'test-model',
      role: 'assistant',
      content: [
        { type: 'text', text: 'First' },
        { type: 'text', text: 'Second' }
      ]
    } as any)).toBe('First\nSecond');
  });

  it('builds recipe requests from normalized product data', () => {
    const request = createRecipeSuggestionRequest({
      name: 'Nutella',
      brands: 'Ferrero',
      categories: 'Spreads',
      ingredients: 'Sugar, hazelnuts',
      allergens: 'milk, nuts',
      nutritionFacts: {
        energy: 539,
        fat: 30.9,
        proteins: 6.3,
        carbohydrates: 57.5
      }
    });

    const text = (request.messages[0].content as { text: string }).text;
    expect(text).toContain('Nutella');
    expect(text).toContain('Energy 539 kcal');
    expect(text).toContain('Sugar, hazelnuts');
  });
});
