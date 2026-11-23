export function hasUnsafeMongoKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || value === undefined) return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeMongoKeys(item, depth + 1));
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (
        key.startsWith('$') ||
        key.includes('.') ||
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype'
      ) {
        return true;
      }
      if (hasUnsafeMongoKeys(nested, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

export function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseOptionalStringParam(
  value: unknown,
  maxLength = 500
): { valid: true; value?: string } | { valid: false } {
  if (value === undefined) return { valid: true, value: undefined };
  if (typeof value !== 'string' || value.length > maxLength) return { valid: false };
  return { valid: true, value: value.trim() };
}
