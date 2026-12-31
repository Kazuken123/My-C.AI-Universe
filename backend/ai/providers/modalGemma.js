import { AIError } from '../errors.js';
import { defaultTimeoutFor } from '../ai-gateway.js';
import {
  buildOpenAICompatibleMessages,
  mapOpenAICompatibleError,
  postOpenAICompatibleChat,
  streamOpenAICompatibleChat
} from './openaiCompatibleTransport.js';

/**
 * Slim Modal Serverless Gemma 4 ProviderPort adapter.
 * Consumes AIGateway.buildNormalizedTurns so recency, variation, and response-alternatives
 * notes work identically across Gemini and Modal Gemma, while enforcing skipExemplars: true
 * and the 120000ms cold-start timeout budget.
 */
export class ModalGemmaPort {
  constructor() {
    this.providerName = 'modal_gemma';
  }

  get endpointUrl() {
    return (
      process.env.MODAL_GEMMA_ENDPOINT ||
      process.env.MODAL_ENDPOINT_URL ||
      process.env.MODAL_GEMMA_URL ||
      process.env.MODAL_API_URL ||
      'https://your-workspace--cai-gemma4-serverless-fastapi-app.modal.run'
    ).replace(/\/+$/, '');
  }

  get apiKey() {
    return (process.env.MODAL_API_KEY || '').trim();
  }

  get modelName() {
    return process.env.MODAL_MODEL || 'gemma-4-thinking';
  }

  buildMessages(character, userMsg, memory = null, options = {}) {
    return buildOpenAICompatibleMessages({
      provider: 'modal_gemma',
      character,
      userMsg,
      memory,
      options,
      modelName: this.modelName,
      extraSystemOptions: { skipExemplars: true }
    });
  }

  #buildRequestPayload(messages, options = {}, stream = false) {
    return {
      model: options?.modelOverride || this.modelName,
      messages,
      temperature: typeof options?.temperature === 'number' ? options.temperature : 1.0,
      top_p: typeof options?.top_p === 'number' ? options.top_p : 0.95,
      top_k: typeof options?.top_k === 'number' ? options.top_k : 64,
      max_tokens: options?.max_tokens || 1024,
      stream
    };
  }

  async generateChat(character, userMsg, memory = null, options = {}) {
    const apiKey = this.apiKey;
    if (!apiKey) {
      throw new AIError('MODAL_API_KEY environment variable is required for Modal Gemma requests', 503);
    }

    const messages = this.buildMessages(character, userMsg, memory, options);
    const url = `${this.endpointUrl}/v1/chat/completions`;
    const timeout = defaultTimeoutFor('modal_gemma', options);
    const payload = this.#buildRequestPayload(messages, options, false);

    return postOpenAICompatibleChat({
      url,
      apiKey,
      payload,
      signal: options?.signal,
      timeout,
      label: 'Modal Gemma',
      logTag: 'MODAL GEMMA',
      timeoutHint: 'cold start or scaling'
    });
  }

  async *generateChatStream(character, userMsg, memory = null, options = {}) {
    if (options?.signal?.aborted) {
      throw mapOpenAICompatibleError(options.signal.reason, {
        label: 'Modal Gemma',
        signal: options?.signal,
        timeoutHint: 'cold start or scaling'
      });
    }

    const apiKey = this.apiKey;
    if (!apiKey) {
      throw new AIError('MODAL_API_KEY environment variable is required for Modal Gemma requests', 503);
    }

    const messages = this.buildMessages(character, userMsg, memory, options);
    const url = `${this.endpointUrl}/v1/chat/completions`;
    const timeout = defaultTimeoutFor('modal_gemma', options);
    const payload = this.#buildRequestPayload(messages, options, true);

    yield* streamOpenAICompatibleChat({
      url,
      apiKey,
      payload,
      signal: options?.signal,
      timeout,
      idleTimeoutMs: options?.idleTimeoutMs,
      label: 'Modal Gemma',
      timeoutHint: 'cold start or scaling'
    });
  }

  async generateRaw({
    model,
    prompt,
    systemInstruction,
    temperature = 0.3,
    maxOutputTokens,
    timeout,
    signal
  } = {}) {
    const apiKey = this.apiKey;
    if (!apiKey) {
      throw new AIError('MODAL_API_KEY environment variable is required for Modal Gemma requests', 503);
    }

    const url = `${this.endpointUrl}/v1/chat/completions`;
    const timeoutMs = timeout || defaultTimeoutFor('modal_gemma');
    const messages = [
      ...(systemInstruction ? [{ role: 'system', content: String(systemInstruction) }] : []),
      { role: 'user', content: String(prompt || '') }
    ];

    return postOpenAICompatibleChat({
      url,
      apiKey,
      payload: {
        model: model || this.modelName,
        messages,
        temperature,
        max_tokens: maxOutputTokens || 512,
        stream: false
      },
      signal,
      timeout: timeoutMs,
      label: 'Modal Gemma',
      logTag: 'MODAL GEMMA',
      timeoutHint: 'cold start or scaling'
    });
  }

  async generateReply(character, userMsg, memory = null, options = {}) {
    return this.generateChat(character, userMsg, memory, options);
  }

  async *generateReplyStream(character, userMsg, memory = null, options = {}) {
    yield* this.generateChatStream(character, userMsg, memory, options);
  }
}

export const ModalGemmaProvider = ModalGemmaPort;
export const modalGemmaProvider = new ModalGemmaPort();
