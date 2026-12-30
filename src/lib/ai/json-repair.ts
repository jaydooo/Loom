import { z } from "zod";

interface JsonSchemaNode {
  type?: string | string[];
  properties?: Record<string, JsonSchemaNode>;
  items?: JsonSchemaNode;
  enum?: unknown[];
  anyOf?: JsonSchemaNode[];
  $ref?: string;
  $defs?: Record<string, JsonSchemaNode>;
  definitions?: Record<string, JsonSchemaNode>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stripReasoningBlocks(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
    .trim();
}

/**
 * Removes trailing commas before } or ] (outside string literals) and escapes
 * raw literal control characters (\n, \r, \t) found inside double-quoted strings.
 */
function sanitizeJsonSyntax(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === '"') {
      out += ch;
      inString = true;
      continue;
    }

    if (ch === ",") {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) j += 1;
      if (input[j] === "}" || input[j] === "]") {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

function collectBalancedObjectCandidates(text: string): string[] {
  const candidates: string[] = [];
  let searchFrom = 0;

  while (searchFrom < text.length) {
    const start = text.indexOf("{", searchFrom);
    if (start === -1) break;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let foundEnd = -1;

    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          foundEnd = i;
          break;
        }
      }
    }

    if (foundEnd === -1) {
      break;
    }

    candidates.push(text.slice(start, foundEnd + 1));
    searchFrom = start + 1;
  }

  return candidates;
}

function tryParseObject(candidate: string): Record<string, unknown> | null {
  for (const attempt of [candidate, sanitizeJsonSyntax(candidate)]) {
    try {
      const parsed = JSON.parse(attempt) as unknown;
      if (isPlainObject(parsed)) {
        return parsed;
      }
    } catch {
      // Try sanitized pass or next candidate.
    }
  }
  return null;
}

export function extractJsonObject(raw: string): unknown {
  const stripped = stripReasoningBlocks(raw);
  if (!stripped.includes("{")) {
    throw new Error("Model response did not contain a JSON object.");
  }

  const sources: string[] = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(stripped)) !== null) {
    if (match[1]?.includes("{")) {
      sources.push(match[1].trim());
    }
  }
  sources.push(stripped);

  let bestCandidate = "";
  let bestParsed: Record<string, unknown> | null = null;
  let sawAnyCandidate = false;

  for (const src of sources) {
    const candidates = collectBalancedObjectCandidates(src);
    if (candidates.length > 0) sawAnyCandidate = true;
    for (const candidate of candidates) {
      if (candidate.length <= bestCandidate.length && bestParsed !== null) {
        continue;
      }
      const parsed = tryParseObject(candidate);
      if (parsed && candidate.length > bestCandidate.length) {
        bestCandidate = candidate;
        bestParsed = parsed;
      }
    }
    if (bestParsed && src !== stripped) {
      break;
    }
  }

  if (bestParsed) {
    return bestParsed;
  }

  if (!sawAnyCandidate) {
    throw new Error("Model response contained malformed or truncated JSON.");
  }
  throw new Error("Model response contained malformed or truncated JSON.");
}

function resolveRef(
  node: JsonSchemaNode,
  root: JsonSchemaNode
): JsonSchemaNode {
  if (!node.$ref) return node;
  const parts = node.$ref.replace(/^#\//, "").split("/");
  let cursor: unknown = root;
  for (const part of parts) {
    if (!isPlainObject(cursor)) return node;
    cursor = cursor[part];
  }
  return isPlainObject(cursor) ? (cursor as JsonSchemaNode) : node;
}

function unwrapNullable(
  rawNode: JsonSchemaNode,
  root: JsonSchemaNode
): { schema: JsonSchemaNode; nullable: boolean } {
  const node = resolveRef(rawNode, root);
  if (Array.isArray(node.type)) {
    const nullable = node.type.includes("null");
    const nonNullTypes = node.type.filter((t) => t !== "null");
    return {
      schema: {
        ...node,
        type: nonNullTypes.length === 1 ? nonNullTypes[0] : nonNullTypes,
      },
      nullable,
    };
  }
  if (Array.isArray(node.anyOf) && node.anyOf.length > 0) {
    const resolved = node.anyOf.map((branch) => resolveRef(branch, root));
    const nullable = resolved.some((branch) => branch.type === "null");
    const nonNull = resolved.filter((branch) => branch.type !== "null");
    if (nonNull.length === 1) {
      return { schema: nonNull[0], nullable };
    }
    return { schema: node, nullable };
  }
  return { schema: node, nullable: node.type === "null" };
}

function camelToSnake(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function lookupPropertyValue(
  obj: Record<string, unknown>,
  propKey: string
): unknown {
  if (Object.prototype.hasOwnProperty.call(obj, propKey)) {
    return obj[propKey];
  }
  const snake = camelToSnake(propKey);
  if (Object.prototype.hasOwnProperty.call(obj, snake)) {
    return obj[snake];
  }
  const targetNorm = normalizeToken(propKey);
  for (const [k, v] of Object.entries(obj)) {
    if (normalizeToken(k) === targetNorm) {
      return v;
    }
  }
  return undefined;
}

function matchEnumValue(
  raw: unknown,
  enumValues: unknown[],
  nullable: boolean
): unknown {
  if (enumValues.includes(raw)) return raw;

  const str = raw == null ? "" : String(raw).trim();
  if (nullable && (str === "" || /^(none|null|n\/a)$/i.test(str))) {
    return null;
  }

  if (
    !nullable &&
    enumValues.includes("none") &&
    /^(?:no|not|never|without|none)(?:\b|[-_])/i.test(str)
  ) {
    return "none";
  }

  const targetNorm = normalizeToken(str);
  if (targetNorm) {
    for (const candidate of enumValues) {
      if (normalizeToken(String(candidate)) === targetNorm) {
        return candidate;
      }
    }
    for (const candidate of enumValues) {
      const candNorm = normalizeToken(String(candidate));
      if (
        candNorm &&
        (candNorm.includes(targetNorm) || targetNorm.includes(candNorm))
      ) {
        return candidate;
      }
    }
  }

  return nullable ? null : enumValues[0];
}

function coerceNode(
  value: unknown,
  rawNode: JsonSchemaNode,
  root: JsonSchemaNode
): unknown {
  const { schema, nullable } = unwrapNullable(rawNode, root);

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return matchEnumValue(value, schema.enum, nullable);
  }

  const primaryType = Array.isArray(schema.type)
    ? schema.type[0]
    : schema.type;

  if (value === undefined || value === null) {
    if (nullable) return null;
    if (primaryType === "array") return [];
    if (primaryType === "string") return "";
    if (primaryType === "number" || primaryType === "integer") return 0;
    if (primaryType === "boolean") return false;
    if (primaryType === "object" || schema.properties) {
      return coerceNode({}, schema, root);
    }
    return null;
  }

  if (primaryType === "object" || schema.properties) {
    const source = isPlainObject(value) ? value : {};
    const out: Record<string, unknown> = {};
    if (schema.properties) {
      for (const [propKey, propSchema] of Object.entries(schema.properties)) {
        const rawProp = lookupPropertyValue(source, propKey);
        out[propKey] = coerceNode(rawProp, propSchema, root);
      }
      return out;
    }
    return source;
  }

  if (primaryType === "array") {
    const itemSchema = schema.items ? resolveRef(schema.items, root) : null;
    if (Array.isArray(value)) {
      return itemSchema
        ? value.map((entry) => coerceNode(entry, itemSchema, root))
        : value;
    }
    if (isPlainObject(value) && itemSchema?.properties) {
      const props = itemSchema.properties;
      if (props.key && props.value) {
        return Object.entries(value).map(([k, v]) =>
          coerceNode(
            { key: k, value: v == null ? "" : String(v) },
            itemSchema,
            root
          )
        );
      }
      if (props.stat && props.delta) {
        return Object.entries(value).map(([k, v]) =>
          coerceNode(
            { stat: k, delta: Number(v) || 0 },
            itemSchema,
            root
          )
        );
      }
      if (props.slot && props.itemName) {
        const itemNameNullable = unwrapNullable(props.itemName, root).nullable;
        return Object.entries(value).map(([k, v]) =>
          coerceNode(
            {
              slot: k,
              itemName:
                v == null || v === ""
                  ? itemNameNullable
                    ? null
                    : ""
                  : String(v),
            },
            itemSchema,
            root
          )
        );
      }
      const hasOwnMatch = Object.keys(props).some(
        (propKey) => lookupPropertyValue(value, propKey) !== undefined
      );
      return hasOwnMatch ? [coerceNode(value, itemSchema, root)] : [];
    }
    return [];
  }

  if (primaryType === "string") {
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }
    return nullable ? null : "";
  }

  if (primaryType === "number" || primaryType === "integer") {
    let parsed = typeof value === "number" ? value : Number.NaN;
    if (!Number.isFinite(parsed) && typeof value === "string") {
      const cleaned = value.trim().replace(/^\+/, "");
      parsed = Number(cleaned);
    }
    if (!Number.isFinite(parsed)) return 0;
    return primaryType === "integer" ? Math.round(parsed) : parsed;
  }

  if (primaryType === "boolean") {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      return /^(true|1|yes)$/i.test(value.trim());
    }
    return Boolean(value);
  }

  return value;
}

export function coerceJsonForSchema<T extends z.ZodTypeAny>(
  rawObj: unknown,
  schema: T
): z.infer<T> {
  const rootSchema = z.toJSONSchema(schema) as JsonSchemaNode;
  const coerced = coerceNode(rawObj, rootSchema, rootSchema);
  return schema.parse(coerced);
}

export function hasMeaningfulContent(data: unknown): boolean {
  if (!isPlainObject(data)) return false;

  if ("narration" in data) {
    return typeof data.narration === "string" && data.narration.trim().length > 0;
  }
  if ("seeds" in data) {
    return (
      Array.isArray(data.seeds) &&
      data.seeds.length > 0 &&
      isPlainObject(data.seeds[0]) &&
      typeof data.seeds[0].title === "string" &&
      data.seeds[0].title.trim().length > 0
    );
  }
  if ("characters" in data && "gmReply" in data) {
    return (
      Array.isArray(data.characters) &&
      data.characters.length > 0 &&
      isPlainObject(data.characters[0]) &&
      typeof data.characters[0].name === "string" &&
      data.characters[0].name.trim().length > 0
    );
  }
  if ("candidates" in data) {
    return (
      Array.isArray(data.candidates) &&
      data.candidates.length > 0 &&
      isPlainObject(data.candidates[0]) &&
      typeof data.candidates[0].name === "string" &&
      data.candidates[0].name.trim().length > 0
    );
  }
  if ("gmReply" in data && "openingHook" in data) {
    return typeof data.gmReply === "string" && data.gmReply.trim().length > 0;
  }
  if ("openingHook" in data && "location" in data && !("gmReply" in data)) {
    return (
      typeof data.openingHook === "string" && data.openingHook.trim().length > 0
    );
  }

  return Object.keys(data).length > 0;
}

export function formatZodIssues(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>
): string {
  return issues
    .slice(0, 2)
    .map((issue) => {
      const pathStr = issue.path.map(String).join(".");
      return pathStr ? `${pathStr}: ${issue.message}` : issue.message;
    })
    .join("; ");
}
