/* eslint-disable @typescript-eslint/no-explicit-any -- rows/JSON from pg and model output are validated at the boundary */
/** Minimal JSON-Schema subset validator for tool inputs (object, string/number/integer/boolean, required, maxLength, enum). */
export function validateAgainstSchema(schema: any, value: unknown): string[] {
  const errors: string[] = [];
  if (schema?.type !== 'object' || typeof value !== 'object' || value === null || Array.isArray(value)) return ['input must be an object'];
  const v = value as Record<string, unknown>;
  const props = (schema.properties ?? {}) as Record<string, any>;
  for (const key of schema.required ?? []) if (!(key in v)) errors.push(`${key} is required`);
  for (const key of Object.keys(v)) if (!(key in props)) errors.push(`${key} is not allowed`);
  for (const [key, def] of Object.entries(props)) {
    if (!(key in v)) continue;
    const x = v[key];
    const ok = def.type === 'integer' ? Number.isInteger(x) : def.type === 'number' ? typeof x === 'number' : typeof x === def.type;
    if (!ok) errors.push(`${key} must be ${def.type}`);
    else if (typeof x === 'string' && def.maxLength && x.length > def.maxLength) errors.push(`${key} is too long`);
    else if (def.enum && !def.enum.includes(x)) errors.push(`${key} must be one of ${def.enum.join(', ')}`);
  }
  return errors;
}
