import { z } from "zod";

/**
 * Makes a model's answer fit: trims text that runs over, drops list items that are unusable, and cuts lists that
 * are too long. A pass that took half an hour should not be lost because one sentence was long.
 */
export function fitTo<T extends z.ZodType>(schema: T, value: unknown): z.output<T> | null {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input" });
  const parsed = schema.safeParse(fit(json as Json, value));
  return parsed.success ? parsed.data : null;
}

/** The same schema without size limits, which a model cannot count towards and would be sent back for breaking. */
export function schemaForModel(schema: z.ZodType) {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input" });
  return JSON.parse(JSON.stringify(json, (key, v) => (["maxLength", "maxItems"].includes(key) && typeof v === "number" ? undefined : v)));
}

interface Json {
  /** A list for simple nullable values: ["string", "null"]. */
  type?: string | string[];
  maxLength?: number;
  maxItems?: number;
  items?: Json;
  properties?: Record<string, Json>;
  required?: string[];
  anyOf?: Json[];
  minLength?: number;
  enum?: unknown[];
}

/** Both ways of writing "or null", brought to one. */
const nullable = (schema: Json) => {
  if (!Array.isArray(schema.type)) return schema;
  const { type, ...rest } = schema;
  return { anyOf: type.map((one) => (one === "null" ? { type: one } : { ...rest, type: one })) };
};

function fit(given: Json, value: unknown): unknown {
  const schema = nullable(given);
  if (schema.anyOf) {
    if (value === null || value === undefined) return null;
    const option = schema.anyOf.find((s) => s.type !== "null");
    if (!option) return value;
    const fitted = fit(option, value);
    return isUsable(option, fitted) ? fitted : null;
  }
  if (typeof value === "string" && schema.maxLength && value.length > schema.maxLength) return cut(value, schema.maxLength);
  if (Array.isArray(value) && schema.items) {
    const { items } = schema;
    return value
      .map((item) => fit(items, item))
      .filter((item) => isUsable(items, item))
      .slice(0, schema.maxItems);
  }
  if (value && typeof value === "object" && schema.properties) {
    return Object.fromEntries(
      Object.entries(schema.properties).map(([key, s]) => {
        const fitted = fit(s, (value as Record<string, unknown>)[key]);
        return [key, nullable(s).anyOf && typeof fitted === "string" && !looksValid(key, fitted) ? null : fitted];
      }),
    );
  }
  return value;
}

/** Rough on purpose: the real schema has the final say, and link checks live there. */
function isUsable(given: Json, value: unknown): boolean {
  const schema = nullable(given);
  if (schema.anyOf) return schema.anyOf.some((option) => (option.type === "null" ? value === null : isUsable(option, value)));
  if (schema.type === "string") return typeof value === "string" && value.trim().length > 0 && (!schema.enum || schema.enum.includes(value));
  if (schema.type !== "object" || !schema.properties) return value !== null && value !== undefined;
  if (!value || typeof value !== "object") return false;
  return Object.entries(schema.properties).every(([key, s]) => {
    const v = (value as Record<string, unknown>)[key];
    if (s.type === "array") return Array.isArray(v);
    if (s.type === "string" && !s.minLength && !s.enum) return typeof v === "string" && looksValid(key, v);
    return isUsable(s, v);
  });
}

const looksValid = (key: string, v: string) => !["url", "source", "profile", "link", "website"].includes(key) || /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(v);

/** Cuts at the end of a sentence when there is one near the limit, and otherwise between words. */
function cut(text: string, max: number) {
  const short = text.slice(0, max);
  const sentence = Math.max(short.lastIndexOf(". "), short.lastIndexOf(".\n"));
  if (sentence > max * 0.6) return short.slice(0, sentence + 1);
  return short.slice(0, Math.max(short.lastIndexOf(" "), max * 0.6)).trimEnd();
}
