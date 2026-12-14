import * as zod from "zod";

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
 * returned unchanged. Throws for Zod 3 schemas, and for Zod 4 schemas that use
 * types JSON Schema cannot represent, rather than sending the API a schema
 * that silently constrains nothing.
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
    return zod.toJSONSchema(schema as zod.ZodType, { target: "draft-07" }) as Record<string, unknown>;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not convert the Zod schema to JSON Schema: ${reason}. Use types JSON Schema can represent (for example z.string() instead of z.date()), or pass a JSON Schema object.`,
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
