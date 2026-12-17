export const VERIFICATION_STATUSES = [
  'draft',
  'in_review',
  'verified',
  'rejected',
  'paused',
  'banned',
] as const;

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

// These limits mirror the CHECK constraints in the database migration.
export const PROFILE_LIMITS = {
  headlineMin: 10,
  headlineMax: 120,
  bioMin: 50,
  bioMax: 2000,
  skillsMax: 20,
  skillLengthMax: 40,
  yearsMax: 60,
  rateMin: 100,
  rateMax: 50000,
  rejectionNoteMin: 10,
} as const;

export interface ProfileInput {
  headline: string;
  bio: string;
  skills: string[];
  yearsExperience: number | null;
  hourlyRateInr: number | null;
  githubUrl: string;
  linkedinUrl: string;
}

export function isVerificationStatus(value: unknown): value is VerificationStatus {
  return typeof value === 'string' && (VERIFICATION_STATUSES as readonly string[]).includes(value);
}

// An engineer may edit and submit only while the profile is a draft or was
// rejected. In review, verified, paused or banned profiles are locked.
export function canEditProfile(status: unknown): boolean {
  return status === 'draft' || status === 'rejected';
}

export function statusLabel(status: unknown): string {
  switch (status) {
    case 'draft':
      return 'Draft (not submitted)';
    case 'in_review':
      return 'In review';
    case 'verified':
      return 'Verified';
    case 'rejected':
      return 'Rejected (you can edit and resubmit)';
    case 'paused':
      return 'Paused';
    case 'banned':
      return 'Banned';
    default:
      return 'No profile yet';
  }
}

// Turns "Python, Go\nAWS" into ['python', 'go', 'aws'] (lowercase, no blanks,
// no duplicates), like the database does.
export function parseSkills(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[,\n]/)) {
    const skill = part.trim().toLowerCase();
    if (skill !== '') {
      seen.add(skill);
    }
  }
  return [...seen].sort();
}

export function parseOptionalInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  return Number.parseInt(trimmed, 10);
}

export function isValidGithubUrl(url: string): boolean {
  return /^https:\/\/github\.com\/[A-Za-z0-9-]+\/?$/.test(url);
}

export function isValidLinkedinUrl(url: string): boolean {
  return /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_%-]+\/?$/.test(url);
}

// Checks that apply every time a draft is saved. Returns a list of problems.
export function validateProfile(input: ProfileInput): string[] {
  const errors: string[] = [];
  const L = PROFILE_LIMITS;

  if (input.headline.length > L.headlineMax) {
    errors.push(`Headline must be ${L.headlineMax} characters or fewer.`);
  }
  if (input.bio.length > L.bioMax) {
    errors.push(`Bio must be ${L.bioMax} characters or fewer.`);
  }
  if (input.skills.length > L.skillsMax) {
    errors.push(`Use at most ${L.skillsMax} skills.`);
  }
  if (input.skills.some((skill) => skill.length > L.skillLengthMax)) {
    errors.push(`Each skill must be ${L.skillLengthMax} characters or fewer.`);
  }
  if (
    input.yearsExperience !== null &&
    (input.yearsExperience < 0 || input.yearsExperience > L.yearsMax)
  ) {
    errors.push(`Years of experience must be between 0 and ${L.yearsMax}.`);
  }
  if (
    input.hourlyRateInr !== null &&
    (input.hourlyRateInr < L.rateMin || input.hourlyRateInr > L.rateMax)
  ) {
    errors.push(`Hourly rate must be between ${L.rateMin} and ${L.rateMax} INR.`);
  }
  if (input.githubUrl !== '' && !isValidGithubUrl(input.githubUrl)) {
    errors.push('GitHub link must look like https://github.com/your-name');
  }
  if (input.linkedinUrl !== '' && !isValidLinkedinUrl(input.linkedinUrl)) {
    errors.push('LinkedIn link must look like https://www.linkedin.com/in/your-name');
  }
  return errors;
}

// What is still missing before a profile may be submitted for review.
export function missingForSubmission(input: ProfileInput): string[] {
  const missing: string[] = [];
  const L = PROFILE_LIMITS;

  if (input.headline.length < L.headlineMin) {
    missing.push(`a headline of at least ${L.headlineMin} characters`);
  }
  if (input.bio.length < L.bioMin) {
    missing.push(`a bio of at least ${L.bioMin} characters`);
  }
  if (input.skills.length < 1) {
    missing.push('at least one skill');
  }
  if (input.yearsExperience === null) {
    missing.push('years of experience');
  }
  if (input.hourlyRateInr === null) {
    missing.push('an hourly rate');
  }
  if (input.githubUrl === '' && input.linkedinUrl === '') {
    missing.push('a GitHub or LinkedIn link');
  }
  return missing;
}

export type ReviewDecision = 'approve' | 'reject';

export function isReviewDecision(value: unknown): value is ReviewDecision {
  return value === 'approve' || value === 'reject';
}

// Returns an error message, or null when the decision and note are fine.
export function validateReview(decision: unknown, note: string): string | null {
  if (!isReviewDecision(decision)) {
    return 'Choose approve or reject.';
  }
  if (decision === 'reject' && note.trim().length < PROFILE_LIMITS.rejectionNoteMin) {
    return `A rejection needs a note of at least ${PROFILE_LIMITS.rejectionNoteMin} characters.`;
  }
  return null;
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}
