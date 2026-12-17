// ============================================================
// VALIDATION — typed, collecting reader for untrusted JSON payloads
// ============================================================
//
// A route handler should never do `const body = await req.json() as Foo`: the
// cast is unchecked, so `kills: null`, `xpGained: NaN` or `placement: -1` flow
// straight into SQL. `PayloadReader` reads each field with an explicit rule,
// records every problem instead of throwing on the first one, and only yields a
// value that has been type-checked and range-checked.
//
// Deliberate policy (documented so the contract is not guessed):
//   - wrong type, `NaN`, `±Infinity`, or a value outside its range is an error;
//   - the cap IS the range limit — a payload above the cap is rejected, which is
//     what stops an oversized `xpGained` from ever reaching the level loop;
//   - optional fields never invent a value: they return their fallback.

export interface FieldIssue {
  field: string;
  message: string;
}

interface BaseRule {
  /** Reject when absent (default `true`). */
  required?: boolean;
}

export interface IntRule extends BaseRule {
  min: number;
  max: number;
}

export interface StrRule extends BaseRule {
  minLength?: number;
  maxLength: number;
  /** Whole-string test, applied after trimming. */
  pattern?: RegExp;
  /** Message shown when `pattern` fails. */
  patternMessage?: string;
}

export interface BoolRule extends BaseRule {
  fallback?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class PayloadReader {
  readonly issues: FieldIssue[] = [];
  private readonly body: Record<string, unknown>;
  private readonly usable: boolean;

  constructor(input: unknown) {
    this.usable = isRecord(input);
    this.body = isRecord(input) ? input : {};
    if (!this.usable) this.add("body", "must be a JSON object");
  }

  get valid(): boolean {
    return this.issues.length === 0;
  }

  /** Records an issue raised by a cross-field rule. */
  add(field: string, message: string): void {
    this.issues.push({ field, message });
  }

  int(field: string, rule: IntRule): number | null {
    const value = this.body[field];
    // Absent is "missing"; present-but-null is malformed and must be reported.
    if (value === undefined) {
      if (rule.required !== false) this.add(field, "is required");
      return null;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.add(field, "must be a finite number");
      return null;
    }
    if (!Number.isInteger(value)) {
      this.add(field, "must be an integer");
      return null;
    }
    if (value < rule.min || value > rule.max) {
      this.add(field, `must be between ${rule.min} and ${rule.max}`);
      return null;
    }
    return value;
  }

  /** Integer with a fallback: absent means "use the default", present is checked. */
  intOr(field: string, rule: IntRule, fallback: number): number {
    if (this.body[field] === undefined) return fallback;
    const parsed = this.int(field, { ...rule, required: false });
    return parsed === null ? fallback : parsed;
  }

  bool(field: string, rule: BoolRule = {}): boolean {
    const value = this.body[field];
    const fallback = rule.fallback ?? false;
    if (value === undefined || value === null) {
      if (rule.required !== false) this.add(field, "is required");
      return fallback;
    }
    if (typeof value !== "boolean") {
      this.add(field, "must be a boolean");
      return fallback;
    }
    return value;
  }

  str(field: string, rule: StrRule): string | null {
    const value = this.body[field];
    if (value === undefined) {
      if (rule.required !== false) this.add(field, "is required");
      return null;
    }
    if (typeof value !== "string") {
      this.add(field, "must be a string");
      return null;
    }
    const trimmed = value.trim();
    const min = rule.minLength ?? 1;
    if (trimmed.length < min) {
      this.add(field, `must be at least ${min} characters`);
      return null;
    }
    if (trimmed.length > rule.maxLength) {
      this.add(field, `must be at most ${rule.maxLength} characters`);
      return null;
    }
    if (rule.pattern && !rule.pattern.test(trimmed)) {
      this.add(field, rule.patternMessage ?? "contains unsupported characters");
      return null;
    }
    return trimmed;
  }

  /** Returns the raw object for a nested field, or `null` when absent. */
  object(field: string): Record<string, unknown> | null {
    const value = this.body[field];
    if (value === undefined || value === null) return null;
    if (!isRecord(value)) {
      this.add(field, "must be an object");
      return null;
    }
    return value;
  }

  /** True when the key exists at all (used for optional patches). */
  has(field: string): boolean {
    return this.body[field] !== undefined;
  }

  /**
   * The raw value when it is a string, otherwise `null`. Used for ids that are
   * read from the query string as well as the body, so both paths share one
   * validator.
   */
  rawString(field: string): string | null {
    const value = this.body[field];
    return typeof value === "string" ? value : null;
  }
}

/** Shared shapes for ids: profile ids are client-generated UUIDs. */
export const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
export const CALLSIGN_PATTERN = /^[A-Za-z0-9 _-]+$/;
export const MAX_ID_LENGTH = 64;
export const MAX_CALLSIGN_LENGTH = 16;
export const MIN_CALLSIGN_LENGTH = 3;
