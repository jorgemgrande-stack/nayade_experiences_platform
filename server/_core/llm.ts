import { Metrics, meter } from "./metering";
import { enforceQuota, reserveQuota } from "./erm/runtime";
import { AiUnavailableError } from "../ai/provider";
import { licensedAiProvider } from "../ai/own";
import { aiCreditStatus, warnAiCredits } from "../ai/credits";
import { aiCreditsFor } from "../../shared/aiCredits";
import { llmFailureLog } from "../ai/llmDiagnostics";

export type Role = "system" | "user" | "assistant" | "tool" | "function";

export type TextContent = {
  type: "text";
  text: string;
};

export type ImageContent = {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
};

export type FileContent = {
  type: "file_url";
  file_url: {
    url: string;
    mime_type?: "audio/mpeg" | "audio/wav" | "application/pdf" | "audio/mp4" | "video/mp4" ;
  };
};

export type MessageContent = string | TextContent | ImageContent | FileContent;

export type Message = {
  role: Role;
  content: MessageContent | MessageContent[];
  name?: string;
  tool_call_id?: string;
};

export type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ToolChoicePrimitive = "none" | "auto" | "required";
export type ToolChoiceByName = { name: string };
export type ToolChoiceExplicit = {
  type: "function";
  function: {
    name: string;
  };
};

export type ToolChoice =
  | ToolChoicePrimitive
  | ToolChoiceByName
  | ToolChoiceExplicit;

export type InvokeParams = {
  messages: Message[];
  tools?: Tool[];
  toolChoice?: ToolChoice;
  tool_choice?: ToolChoice;
  maxTokens?: number;
  max_tokens?: number;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type InvokeResult = {
  id: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: Role;
      content: string | Array<TextContent | ImageContent | FileContent>;
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

export type JsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

export type OutputSchema = JsonSchema;

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: JsonSchema };

const ensureArray = (
  value: MessageContent | MessageContent[]
): MessageContent[] => (Array.isArray(value) ? value : [value]);

const normalizeContentPart = (
  part: MessageContent
): TextContent | ImageContent | FileContent => {
  if (typeof part === "string") {
    return { type: "text", text: part };
  }

  if (part.type === "text") {
    return part;
  }

  if (part.type === "image_url") {
    return part;
  }

  if (part.type === "file_url") {
    return part;
  }

  throw new Error("Unsupported message content part");
};

const normalizeMessage = (message: Message) => {
  const { role, name, tool_call_id } = message;

  if (role === "tool" || role === "function") {
    const content = ensureArray(message.content)
      .map(part => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("\n");

    return {
      role,
      name,
      tool_call_id,
      content,
    };
  }

  const contentParts = ensureArray(message.content).map(normalizeContentPart);

  // If there's only text content, collapse to a single string for compatibility
  if (contentParts.length === 1 && contentParts[0].type === "text") {
    return {
      role,
      name,
      content: contentParts[0].text,
    };
  }

  return {
    role,
    name,
    content: contentParts,
  };
};

const normalizeToolChoice = (
  toolChoice: ToolChoice | undefined,
  tools: Tool[] | undefined
): "none" | "auto" | ToolChoiceExplicit | undefined => {
  if (!toolChoice) return undefined;

  if (toolChoice === "none" || toolChoice === "auto") {
    return toolChoice;
  }

  if (toolChoice === "required") {
    if (!tools || tools.length === 0) {
      throw new Error(
        "tool_choice 'required' was provided but no tools were configured"
      );
    }

    if (tools.length > 1) {
      throw new Error(
        "tool_choice 'required' needs a single tool or specify the tool name explicitly"
      );
    }

    return {
      type: "function",
      function: { name: tools[0].function.name },
    };
  }

  if ("name" in toolChoice) {
    return {
      type: "function",
      function: { name: toolChoice.name },
    };
  }

  return toolChoice;
};

const normalizeResponseFormat = ({
  responseFormat,
  response_format,
  outputSchema,
  output_schema,
}: {
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
}):
  | { type: "json_schema"; json_schema: JsonSchema }
  | { type: "text" }
  | { type: "json_object" }
  | undefined => {
  const explicitFormat = responseFormat || response_format;
  if (explicitFormat) {
    if (
      explicitFormat.type === "json_schema" &&
      !explicitFormat.json_schema?.schema
    ) {
      throw new Error(
        "responseFormat json_schema requires a defined schema object"
      );
    }
    return explicitFormat;
  }

  const schema = outputSchema || output_schema;
  if (!schema) return undefined;

  if (!schema.name || !schema.schema) {
    throw new Error("outputSchema requires both name and schema");
  }

  return {
    type: "json_schema",
    json_schema: {
      name: schema.name,
      schema: schema.schema,
      ...(typeof schema.strict === "boolean" ? { strict: schema.strict } : {}),
    },
  };
};

/** Tokens de salida que se reservan antes de la llamada (lo que pase de aquí entra por la medición posterior). */
export const LLM_OUTPUT_RESERVE = 1024;

/** Tope de tokens de salida por llamada (y valor por defecto si quien llama no indica `maxTokens`). */
export const MAX_OUTPUT_TOKENS = 32768;
/** Mínimo cuando se pide razonamiento (`thinking`): el tope de salida debe superar su presupuesto de 128 tokens. */
const MIN_OUTPUT_TOKENS_WITH_THINKING = 256;

/**
 * Tokens de salida de la llamada: `maxTokens` (o `max_tokens`) si es un entero positivo, nunca por encima de
 * MAX_OUTPUT_TOKENS; sin indicarlo, MAX_OUTPUT_TOKENS como hasta ahora.
 */
export function resolveMaxTokens(params: Pick<InvokeParams, "maxTokens" | "max_tokens">, withThinking = false): number {
  const asked = params.maxTokens ?? params.max_tokens;
  if (typeof asked !== "number" || !Number.isFinite(asked) || asked < 1) return MAX_OUTPUT_TOKENS;
  const n = Math.min(MAX_OUTPUT_TOKENS, Math.floor(asked));
  return withThinking ? Math.max(MIN_OUTPUT_TOKENS_WITH_THINKING, n) : n;
}

/**
 * Estimación de los tokens de entrada antes de la llamada (≈ 4 caracteres por token del texto, más 4 por mensaje). Las
 * imágenes y ficheros no cuentan: se miden después con lo que devuelve el proveedor. Pura.
 */
export function estimatePromptTokens(messages: readonly Message[], tools?: readonly Tool[]): number {
  let chars = 0;
  for (const m of messages) {
    const parts = Array.isArray(m.content) ? m.content : [m.content];
    for (const p of parts) chars += typeof p === "string" ? p.length : p.type === "text" ? p.text.length : 0;
  }
  if (tools?.length) chars += JSON.stringify(tools).length;
  return Math.ceil(chars / 4) + 4 * messages.length;
}

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  // Proveedor de la empresa en curso (propio, central de Big Elephant o ninguno); nunca la cuenta de otra instalación
  const provider = await licensedAiProvider();
  if (!provider) throw new AiUnavailableError();
  // Cuota mensual de tokens de la plataforma (cantidad 0: solo comprueba que no esté ya excedida). Con la cuenta propia
  // de la empresa el coste es suyo y no se frena aquí.
  if (provider.source !== "tenant") {
    try {
      await enforceQuota(Metrics.LLM_TOKENS_INPUT, 0);
      await enforceQuota(Metrics.LLM_TOKENS_OUTPUT, 0);
      // Prueba gratuita: cuota de prueba de la IA de la plataforma (server/trialRestrictions.ts)
      const { enforceTrialQuota } = await import("../trialRestrictions");
      await enforceTrialQuota(Metrics.LLM_TOKENS_INPUT, 0);
      await enforceTrialQuota(Metrics.LLM_TOKENS_OUTPUT, 0);
    } catch (e) {
      // Diagnóstico sin datos sensibles (ver server/ai/llmDiagnostics.ts)
      console.warn(JSON.stringify(llmFailureLog(e, provider)));
      throw e;
    }
  }

  const {
    messages,
    tools,
    toolChoice,
    tool_choice,
    outputSchema,
    output_schema,
    responseFormat,
    response_format,
  } = params;

  const payload: Record<string, unknown> = {
    model: provider.model,
    messages: messages.map(normalizeMessage),
  };

  if (tools && tools.length > 0) {
    payload.tools = tools;
  }

  const normalizedToolChoice = normalizeToolChoice(
    toolChoice || tool_choice,
    tools
  );
  if (normalizedToolChoice) {
    payload.tool_choice = normalizedToolChoice;
  }

  payload.max_tokens = resolveMaxTokens(params, provider.source === "installation");
  if (provider.source === "installation") payload.thinking = {
    "budget_tokens": 128
  }

  const normalizedResponseFormat = normalizeResponseFormat({
    responseFormat,
    response_format,
    outputSchema,
    output_schema,
  });

  if (normalizedResponseFormat) {
    payload.response_format = normalizedResponseFormat;
  }

  // IA de la plataforma: reserva atómica entre réplicas de la entrada estimada y de una salida moderada; tras la llamada
  // se liquida con lo que devuelve el proveedor (lo no usado vuelve; lo que exceda entra por la medición)
  // Elephant IA: antes de llamar se aparta 1 crédito (sin bolsa no se llama); después se cuenta lo realmente gastado
  const creditsBefore = provider.source === "central" ? await aiCreditStatus() : null;
  const creditRes = provider.source === "central" ? await reserveQuota(Metrics.AI_CREDITS, 1) : null;
  let spent = 0;
  let inRes: Awaited<ReturnType<typeof reserveQuota>> | null = null;
  let outRes: Awaited<ReturnType<typeof reserveQuota>> | null = null;
  let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
  let result: InvokeResult;
  try {
    inRes = provider.source !== "tenant" ? await reserveQuota(Metrics.LLM_TOKENS_INPUT, estimatePromptTokens(messages, tools)) : null;
    outRes = provider.source !== "tenant" ? await reserveQuota(Metrics.LLM_TOKENS_OUTPUT, LLM_OUTPUT_RESERVE) : null;
    const response = await fetch(provider.chatUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `LLM invoke failed: ${response.status} ${response.statusText} – ${errorText}`
      );
    }

    result = (await response.json()) as InvokeResult;
    usage = result.usage as
      | { prompt_tokens?: number; completion_tokens?: number }
      | undefined;
    // Con la cuenta propia de la empresa el coste lo paga ella: se mide aparte y no entra en el coste de la plataforma
    if (provider.source === "tenant") {
      const own = (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);
      if (own) meter(Metrics.LLM_OWN_TOKENS, own, "token");
    } else {
      if (usage?.prompt_tokens) meter(Metrics.LLM_TOKENS_INPUT, usage.prompt_tokens, "token");
      if (usage?.completion_tokens) meter(Metrics.LLM_TOKENS_OUTPUT, usage.completion_tokens, "token");
      if (provider.source === "central") {
        spent = aiCreditsFor(usage?.prompt_tokens ?? 0, usage?.completion_tokens ?? 0);
        meter(Metrics.AI_CREDITS, spent, "credit");
        warnAiCredits(creditsBefore, spent);
      }
    }
  } catch (e) {
    // Diagnóstico sin datos sensibles: categoría y código HTTP, nunca la clave, el texto del proveedor ni los mensajes
    console.warn(JSON.stringify(llmFailureLog(e, provider)));
    throw e;
  } finally {
    // Sin respuesta (error o excepción) el consumo medido es 0: se devuelve toda la reserva
    await inRes?.settle(usage?.prompt_tokens ?? 0);
    await outRes?.settle(usage?.completion_tokens ?? 0);
    await creditRes?.settle(spent);
  }
  return result;
}
