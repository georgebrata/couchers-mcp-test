const DECIMAL_ID = /^[0-9]+$/;

export function parseDecimalId(value: string, field: string): string {
  const trimmed = value.trim();
  if (!DECIMAL_ID.test(trimmed)) {
    throw new Error(`${field} must be a decimal integer string`);
  }
  return trimmed;
}

export function parseUint32Id(value: string, field: string): number {
  const id = parseDecimalId(value, field);
  const asNumber = Number(id);
  if (!Number.isInteger(asNumber) || asNumber < 0 || asNumber > 0xffff_ffff) {
    throw new Error(`${field} must be a uint32 decimal string`);
  }
  return asNumber;
}

export function clampPageSize(value: number | undefined, fallback = 20): number {
  const size = value ?? fallback;
  if (!Number.isInteger(size) || size < 1) {
    return fallback;
  }
  return Math.min(size, 50);
}
