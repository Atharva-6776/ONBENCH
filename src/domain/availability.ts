// These limits mirror the checks in the slice 4 migration.
export const SLOT_RULES = {
  stepMinutes: 30,
  maxHours: 8,
  maxDaysAhead: 60,
} as const;

export const SEARCH_RULES = {
  defaultDays: 14,
  minDays: 1,
  maxDays: 60,
  rateMin: 100,
  rateMax: 50000,
  skillMax: 40,
} as const;

const STEP_MS = SLOT_RULES.stepMinutes * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// India has no daylight saving, so IST is always UTC+05:30.
const IST_OFFSET = '+05:30';

// Turns an India date and time ("2026-12-20", "15:30") into a UTC ISO string.
// Returns null for anything that is not a real date and time.
export function istToUtcIso(date: string, time: string): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dateMatch || !timeMatch) {
    return null;
  }

  const [year, month, day] = [dateMatch[1], dateMatch[2], dateMatch[3]].map(Number);
  const [hour, minute] = [timeMatch[1], timeMatch[2]].map(Number);
  if (hour > 23 || minute > 59) {
    return null;
  }

  // Reject dates like 2026-02-31 that JavaScript would silently roll over.
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  const parsed = new Date(`${date}T${time}:00${IST_OFFSET}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

// Returns an error message, or null when the slot is acceptable.
export function validateSlot(
  startIso: string,
  endIso: string,
  now: Date = new Date()
): string | null {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);

  if (Number.isNaN(start) || Number.isNaN(end)) {
    return 'Enter a valid date and times.';
  }
  if (end <= start) {
    return 'The end time must be after the start time.';
  }
  if (start % STEP_MS !== 0 || end % STEP_MS !== 0) {
    return 'Times must be on the hour or half hour.';
  }
  if (end - start > SLOT_RULES.maxHours * HOUR_MS) {
    return `A slot can be at most ${SLOT_RULES.maxHours} hours.`;
  }
  if (start <= now.getTime()) {
    return 'The slot must start in the future.';
  }
  if (start > now.getTime() + SLOT_RULES.maxDaysAhead * DAY_MS) {
    return `Slots can be at most ${SLOT_RULES.maxDaysAhead} days ahead.`;
  }
  return null;
}

// Shows a UTC timestamp in India time, for example "Wed, 16 Dec, 3:30 pm".
export function formatIst(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'unknown time';
  }
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export interface SearchQuery {
  skill: string | null;
  maxRate: number | null;
  days: number;
  errors: string[];
}

type RawValue = string | string[] | undefined;

function firstValue(value: RawValue): string {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' ? single.trim() : '';
}

// Reads the search form values from the URL and checks them.
export function parseSearchParams(raw: {
  skill?: RawValue;
  maxRate?: RawValue;
  days?: RawValue;
}): SearchQuery {
  const errors: string[] = [];
  const S = SEARCH_RULES;

  const skillText = firstValue(raw.skill).toLowerCase();
  let skill: string | null = null;
  if (skillText.length > S.skillMax) {
    errors.push(`Skill must be ${S.skillMax} characters or fewer.`);
  } else if (skillText !== '') {
    skill = skillText;
  }

  const rateText = firstValue(raw.maxRate);
  let maxRate: number | null = null;
  if (rateText !== '') {
    const rate = /^\d+$/.test(rateText) ? Number.parseInt(rateText, 10) : NaN;
    if (Number.isNaN(rate) || rate < S.rateMin || rate > S.rateMax) {
      errors.push(`Maximum rate must be a whole number from ${S.rateMin} to ${S.rateMax}.`);
    } else {
      maxRate = rate;
    }
  }

  const daysText = firstValue(raw.days);
  let days: number = S.defaultDays;
  if (daysText !== '') {
    const parsed = /^\d+$/.test(daysText) ? Number.parseInt(daysText, 10) : NaN;
    if (Number.isNaN(parsed) || parsed < S.minDays || parsed > S.maxDays) {
      errors.push(`Days must be a whole number from ${S.minDays} to ${S.maxDays}.`);
    } else {
      days = parsed;
    }
  }

  return { skill, maxRate, days, errors };
}
