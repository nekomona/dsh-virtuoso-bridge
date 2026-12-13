/** Minimal JSON-Schema subset used by the MCP tool registry. */

export function validate(schema, value, path = '$') {
  const errors = []
  walk(schema, value, path, errors)
  return errors
}

export function validateArguments(tool, args) {
  if (args === undefined || args === null) args = {}
  if (typeof args !== 'object' || Array.isArray(args)) return ['$ must be an object']
  if (!tool || !tool.inputSchema) return []
  return validate(tool.inputSchema, args)
}

function walk(schema, value, path, errors) {
  if (!schema || typeof schema !== 'object') return
  if (schema.enum && !schema.enum.some((item) => item === value)) {
    errors.push(path + ' must be one of ' + schema.enum.join(', '))
  }
  if (schema.type) {
    if (!typeMatches(schema.type, value)) {
      errors.push(path + ' must be ' + schema.type)
      return
    }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(path + ' is shorter than ' + schema.minLength)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(path + ' is longer than ' + schema.maxLength)
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(path + ' is below ' + schema.minimum)
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(path + ' is above ' + schema.maximum)
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(path + ' has fewer than ' + schema.minItems + ' items')
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(path + ' has more than ' + schema.maxItems + ' items')
    if (schema.items && typeof schema.items === 'object') {
      value.forEach((item, index) => walk(schema.items, item, path + '[' + index + ']', errors))
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(path + '.' + key + ' is required')
    }
    const properties = schema.properties || {}
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) walk(properties[key], item, path + '.' + key, errors)
      else if (schema.additionalProperties === false) errors.push(path + '.' + key + ' is not allowed')
    }
  }
}

function typeMatches(type, value) {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    case 'array':
      return Array.isArray(value)
    case 'string':
      return typeof value === 'string'
    case 'integer':
      return Number.isInteger(value)
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'null':
      return value === null
    default:
      return true
  }
}
