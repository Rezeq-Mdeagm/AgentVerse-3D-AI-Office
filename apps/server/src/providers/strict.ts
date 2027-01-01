/* Some services only take a form in which nothing is left open: each object names all of its fields, each field is
   always there, and a field that may be missing says "null" instead. These two go from our forms to that and back. */

type Schema = Record<string, unknown>;

/** Limits that the services refuse. The answer is checked against the real form afterwards anyway. */
const LIMITS = ['minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'format', 'default'];

export function strictSchema(schema: Schema): Schema {
  const out: Schema = Object.fromEntries(Object.entries(schema).filter(([k]) => !LIMITS.includes(k)));
  if (out.items) out.items = strictSchema(out.items as Schema);
  for (const k of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(out[k])) out[k] = (out[k] as Schema[]).map(strictSchema);
  if (out.properties) {
    const must = new Set(Array.isArray(out.required) ? (out.required as string[]) : []);
    out.properties = Object.fromEntries(Object.entries(out.properties as Record<string, Schema>).map(([k, p]) => [k, must.has(k) ? strictSchema(p) : { anyOf: [strictSchema(p), { type: 'null' }] }]));
    out.required = Object.keys(out.properties as object);
    out.additionalProperties = false;
  }
  return out;
}

/** Takes the fields out again that only say "nothing here". */
export function withoutNulls(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutNulls);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (x === null ? [] : [[k, withoutNulls(x)]])));
}
