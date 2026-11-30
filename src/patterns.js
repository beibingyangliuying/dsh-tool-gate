/**
 * Pure helpers behind Tool Gate: pattern parsing, rule lookup, and name matching.
 *
 * A rule is a map from preset id to a list of tool-name patterns. Patterns are
 * plain tool names by default; `*` matches any run of characters and `?` matches
 * one character. The special preset key `*` is a baseline that applies to every
 * preset; a preset's own entry adds to it rather than replacing it.
 *
 * @example
 * rulesFor({ standard: ['mnemon_*'], '*': ['todo_write'] }, 'standard')
 * // => ['todo_write', 'mnemon_*']
 */

/** Escape every regular-expression metacharacter in one literal fragment. */
function escapeRegExp(literal) {
  return literal.replace(/[|\\{}()[\]^$+*?.-]/g, '\\$&')
}

/**
 * Compile one glob pattern into an anchored regular expression.
 *
 * @param pattern - a tool name where `*` and `?` are special.
 * @returns an anchored matcher for that pattern.
 */
export function globToRegExp(pattern) {
  const source = [...pattern]
    .map((char) => (char === '*' ? '.*' : char === '?' ? '.' : escapeRegExp(char)))
    .join('')
  return new RegExp(`^${source}$`)
}

/**
 * Normalize whatever configuration holds into a clean pattern list.
 *
 * Accepts an array or a newline/comma separated string, trims every entry,
 * drops empty entries, and removes duplicates while preserving first-seen order.
 *
 * @param value - raw patterns from configuration or a draft field.
 * @returns the normalized patterns.
 */
export function normalizePatterns(value) {
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\n,]/) : []
  const seen = new Set()
  const patterns = []
  for (const part of parts) {
    const pattern = String(part).trim()
    if (pattern === '' || seen.has(pattern)) continue
    seen.add(pattern)
    patterns.push(pattern)
  }
  return patterns
}

/**
 * Normalize a whole rules map, dropping presets that end up with no patterns.
 *
 * @param rules - raw preset-id to patterns map.
 * @returns a fresh map with normalized pattern lists.
 */
export function normalizeRules(rules) {
  const normalized = {}
  if (rules === null || typeof rules !== 'object') return normalized
  for (const [preset, patterns] of Object.entries(rules)) {
    const list = normalizePatterns(patterns)
    if (list.length > 0) normalized[preset] = list
  }
  return normalized
}

/**
 * Patterns that apply to one preset: the `*` baseline plus the preset's own
 * entry.
 *
 * An agent without a resolved preset inherits nothing from this gate, so it
 * returns no patterns even when a `*` baseline exists.
 *
 * @param rules - normalized or raw rules map.
 * @param preset - the agent's preset id, or undefined when it has none.
 * @returns the patterns that apply, normalized and deduplicated.
 */
export function rulesFor(rules, preset) {
  if (preset === undefined || preset === null) return []
  const map = rules !== null && typeof rules === 'object' ? rules : {}
  const own = Object.prototype.hasOwnProperty.call(map, preset) ? map[preset] : []
  return normalizePatterns([...normalizePatterns(map['*']), ...normalizePatterns(own)])
}

/**
 * Expand patterns against a universe of tool names.
 *
 * @param patterns - raw or normalized patterns.
 * @param names - every tool name the agent could be restricted out of.
 * @returns the matched names, deduplicated and sorted.
 */
export function expandPatterns(patterns, names) {
  const matchers = normalizePatterns(patterns).map(globToRegExp)
  if (matchers.length === 0) return []
  const matched = new Set()
  for (const name of names) {
    if (matchers.some((matcher) => matcher.test(name))) matched.add(name)
  }
  return [...matched].sort()
}

/**
 * Stable signature of a deny set, used to skip redundant re-applications.
 *
 * @param names - tool names in the current deny set.
 * @returns the sorted names joined into one comparable string.
 */
export function denySignature(names) {
  return [...names].sort().join('\n')
}
