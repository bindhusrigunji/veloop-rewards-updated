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

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  'qwerty123',
  'admin123',
  'letmein1'
]);

export function validatePasswordStrength(password: unknown): { valid: boolean; message?: string } {
  if (typeof password !== 'string') {
    return { valid: false, message: 'Password must be a valid string' };
  }
  if (password.length < 8 || password.length > 128) {
    return { valid: false, message: 'Password must be 8-128 characters long' };
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      valid: false,
      message: 'Password must contain at least one uppercase letter, one lowercase letter, and one number'
    };
  }
  if (COMMON_WEAK_PASSWORDS.has(password.toLowerCase())) {
    return { valid: false, message: 'Password is too common; please choose a stronger password' };
  }
  return { valid: true };
}

