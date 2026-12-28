import * as zod from "zod";

/** Any Zod schema the SDK accepts and converts to JSON Schema (Zod 4 only). */
export type AnyZodSchema = zod.ZodTypeAny;

/** Output type of a Zod schema. */
export type InferZodSchema<T> = T extends zod.ZodTypeAny ? zod.infer<T> : unknown;

/**
 * Detects Zod schemas of either major version. Zod 3 schemas are still
 * detected so that zodSchemaToJsonSchema can reject them with a clear error
 * instead of sending the schema object to the API unconverted.
 */
export function isZodSchema(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const schema = value as Record<string, unknown>;

  const hasV3Markers =
    "_def" in schema &&
    (typeof schema.safeParse === "function" ||
      typeof schema.parse === "function");

  const hasV4Markers = "_zod" in schema && typeof schema._zod === "object";

  return hasV3Markers || hasV4Markers;
}

function isZodV4Schema(schema: unknown): boolean {
  if (!schema || typeof schema !== "object") return false;
  return "_zod" in schema && typeof (schema as Record<string, unknown>)._zod === "object";
}

/**
 * Converts a Zod 4 schema to a draft-07 JSON Schema; any non-Zod value is
 * returned unchanged. Throws for Zod 3 schemas. Fields whose types JSON Schema
 * cannot represent (z.date(), z.bigint(), .transform(), ...) become `{}`
 * (unconstrained) while the rest of the schema is kept.
 */
export function zodSchemaToJsonSchema(schema: unknown): Record<string, unknown> | unknown {
  if (!isZodSchema(schema)) {
    return schema;
  }

  if (!isZodV4Schema(schema)) {
    throw new Error(
      'Zod 3 schemas are not supported. Upgrade to Zod 4 ("zod@^4.6.6") and pass a Zod 4 schema, or pass a JSON Schema object.',
    );
  }

  try {
    return zod.toJSONSchema(schema as zod.ZodType, {
      target: "draft-07",
      unrepresentable: "any",
    }) as Record<string, unknown>;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not convert the Zod schema to JSON Schema: ${reason}. Pass a JSON Schema object instead.`,
    );
  }
}

export function looksLikeZodShape(obj: unknown): boolean {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const values = Object.values(obj);
  if (values.length === 0) return false;
  return values.some(
    (v) =>
      v &&
      typeof v === "object" &&
      (v as Record<string, unknown>)._def &&
      typeof (v as Record<string, unknown>).safeParse === "function"
  );
}
