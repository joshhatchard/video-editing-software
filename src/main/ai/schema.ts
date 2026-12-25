/**
 * The AiReply JSON Schema comes from zod with validation keywords (min/max, patterns, defaults) that
 * structured-output engines either reject or ignore. We validate with zod afterwards anyway, so the
 * schema handed to a CLI only needs the shape. Two flavours:
 *  - portableSchema: shape only, closed objects (Claude Code `--json-schema`).
 *  - strictSchema: also every property required, optional ones nullable (Codex `--output-schema`, which
 *    uses OpenAI strict mode). Pair it with `stripNulls` on the reply.
 */
type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type Obj = { [k: string]: Json }

const DROP = new Set([
  '$schema',
  'default',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'pattern',
  'format',
  'propertyNames',
])

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** A free-form map (z.record): no fixed properties, so it can't be expressed in a closed schema. */
const isRecord = (s: Json): boolean =>
  isObj(s) &&
  s.type === 'object' &&
  !isObj(s.properties) &&
  (isObj(s.additionalProperties) || 'propertyNames' in s)

export function portableSchema(node: unknown): Json {
  if (Array.isArray(node)) return node.map(portableSchema)
  if (!isObj(node)) return node as Json
  const out: Obj = {}
  for (const [k, v] of Object.entries(node)) {
    if (DROP.has(k)) continue
    if (k === 'oneOf') out.anyOf = portableSchema(v)
    else if (k === 'const') out.enum = [v]
    else out[k] = portableSchema(v)
  }
  if (isObj(out.properties)) {
    const props: Obj = {}
    for (const [k, v] of Object.entries(out.properties)) if (!isRecord(v)) props[k] = v
    out.properties = props
    if (Array.isArray(out.required))
      out.required = out.required.filter((r) => typeof r === 'string' && r in props)
    out.additionalProperties = false
  }
  return out
}

export function strictSchema(node: unknown): Json {
  return makeStrict(portableSchema(node))
}

function makeStrict(node: Json): Json {
  if (Array.isArray(node)) return node.map(makeStrict)
  if (!isObj(node)) return node
  const out: Obj = {}
  for (const [k, v] of Object.entries(node)) out[k] = k === 'properties' ? v : makeStrict(v)
  if (isObj(out.properties)) {
    const required = new Set(Array.isArray(out.required) ? out.required : [])
    const props: Obj = {}
    for (const [k, v] of Object.entries(out.properties)) {
      const strictChild = makeStrict(v)
      props[k] = required.has(k) ? strictChild : nullable(strictChild)
    }
    out.properties = props
    out.required = Object.keys(props)
  }
  return out
}

function nullable(s: Json): Json {
  if (isObj(s) && Array.isArray(s.anyOf)) {
    return s.anyOf.some((x) => isObj(x) && x.type === 'null')
      ? s
      : { ...s, anyOf: [...s.anyOf, { type: 'null' }] }
  }
  return { anyOf: [s, { type: 'null' }] }
}

/**
 * Remove null-valued keys that strict mode forced the model to emit for optional fields, so zod sees
 * them as absent. The top-level `editList` keeps its null: it is a real "no changes" answer.
 */
export function stripNulls(reply: unknown): unknown {
  if (!isObj(reply)) return reply
  const { editList, ...rest } = reply
  const cleaned = strip(rest) as Obj
  return 'editList' in reply ? { ...cleaned, editList: editList === null ? null : strip(editList) } : cleaned
}

function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip)
  if (!isObj(v)) return v
  const out: Obj = {}
  for (const [k, x] of Object.entries(v)) if (x !== null) out[k] = strip(x) as Json
  return out
}
