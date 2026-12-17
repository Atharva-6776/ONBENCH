import { describe, expect, it } from 'vitest';
import {
  canEditProfile,
  isUuid,
  isValidGithubUrl,
  isValidLinkedinUrl,
  isVerificationStatus,
  missingForSubmission,
  parseOptionalInt,
  parseSkills,
  statusLabel,
  validateProfile,
  validateReview,
  type ProfileInput,
} from '../src/domain/engineerProfile';

const complete: ProfileInput = {
  headline: 'Backend engineer with Postgres focus',
  bio: 'I have built and operated production backend systems for six years, mostly Python and Go services on AWS.',
  skills: ['aws', 'go', 'python'],
  yearsExperience: 6,
  hourlyRateInr: 1200,
  githubUrl: 'https://github.com/someone',
  linkedinUrl: '',
};

describe('canEditProfile', () => {
  it('allows draft and rejected', () => {
    expect(canEditProfile('draft')).toBe(true);
    expect(canEditProfile('rejected')).toBe(true);
  });
  it('locks every other status and unknown values', () => {
    for (const status of [
      'in_review',
      'verified',
      'paused',
      'banned',
      '',
      null,
      undefined,
      'admin',
    ]) {
      expect(canEditProfile(status)).toBe(false);
    }
  });
});

describe('isVerificationStatus and statusLabel', () => {
  it('recognises the six statuses only', () => {
    for (const status of ['draft', 'in_review', 'verified', 'rejected', 'paused', 'banned']) {
      expect(isVerificationStatus(status)).toBe(true);
    }
    expect(isVerificationStatus('applied')).toBe(false);
    expect(isVerificationStatus(null)).toBe(false);
  });
  it('labels a missing profile', () => {
    expect(statusLabel(null)).toBe('No profile yet');
    expect(statusLabel('verified')).toBe('Verified');
  });
});

describe('parseSkills', () => {
  it('lowercases, trims, dedupes and sorts', () => {
    expect(parseSkills('Python, go,\nPYTHON,  AWS ,')).toEqual(['aws', 'go', 'python']);
  });
  it('returns an empty list for blank input', () => {
    expect(parseSkills('  , \n ')).toEqual([]);
  });
});

describe('parseOptionalInt', () => {
  it('parses whole numbers only', () => {
    expect(parseOptionalInt(' 42 ')).toBe(42);
    expect(parseOptionalInt('')).toBeNull();
    expect(parseOptionalInt('4.5')).toBeNull();
    expect(parseOptionalInt('-3')).toBeNull();
    expect(parseOptionalInt('12abc')).toBeNull();
  });
});

describe('URL checks', () => {
  it('accepts normal GitHub and LinkedIn profile links', () => {
    expect(isValidGithubUrl('https://github.com/some-one')).toBe(true);
    expect(isValidLinkedinUrl('https://www.linkedin.com/in/some-one')).toBe(true);
    expect(isValidLinkedinUrl('https://in.linkedin.com/in/some-one/')).toBe(true);
  });
  it('rejects other hosts, http and sub-paths', () => {
    expect(isValidGithubUrl('http://github.com/someone')).toBe(false);
    expect(isValidGithubUrl('https://github.com.evil.example/x')).toBe(false);
    expect(isValidGithubUrl('https://github.com/someone/repo')).toBe(false);
    expect(isValidLinkedinUrl('https://linkedin.com/company/acme')).toBe(false);
  });
});

describe('validateProfile', () => {
  it('accepts a complete profile', () => {
    expect(validateProfile(complete)).toEqual([]);
  });
  it('accepts an empty draft', () => {
    expect(
      validateProfile({
        headline: '',
        bio: '',
        skills: [],
        yearsExperience: null,
        hourlyRateInr: null,
        githubUrl: '',
        linkedinUrl: '',
      })
    ).toEqual([]);
  });
  it('reports every broken limit', () => {
    const errors = validateProfile({
      ...complete,
      headline: 'x'.repeat(121),
      bio: 'x'.repeat(2001),
      skills: Array.from({ length: 21 }, (_, i) => `s${i}`),
      yearsExperience: 61,
      hourlyRateInr: 99,
      githubUrl: 'https://evil.example',
      linkedinUrl: 'nope',
    });
    expect(errors).toHaveLength(7);
  });
  it('rejects an over-long skill and a too-high rate', () => {
    expect(validateProfile({ ...complete, skills: ['x'.repeat(41)] })).toHaveLength(1);
    expect(validateProfile({ ...complete, hourlyRateInr: 50001 })).toHaveLength(1);
  });
});

describe('missingForSubmission', () => {
  it('is empty for a complete profile', () => {
    expect(missingForSubmission(complete)).toEqual([]);
  });
  it('lists everything missing from an empty draft', () => {
    expect(
      missingForSubmission({
        headline: '',
        bio: '',
        skills: [],
        yearsExperience: null,
        hourlyRateInr: null,
        githubUrl: '',
        linkedinUrl: '',
      })
    ).toHaveLength(6);
  });
  it('accepts a LinkedIn link in place of GitHub', () => {
    expect(
      missingForSubmission({
        ...complete,
        githubUrl: '',
        linkedinUrl: 'https://www.linkedin.com/in/x',
      })
    ).toEqual([]);
  });
});

describe('validateReview', () => {
  it('lets an approval go through without a note', () => {
    expect(validateReview('approve', '')).toBeNull();
  });
  it('requires a real note to reject', () => {
    expect(validateReview('reject', 'short')).not.toBeNull();
    expect(validateReview('reject', '   too short  ')).not.toBeNull();
    expect(validateReview('reject', 'Please add a real GitHub link.')).toBeNull();
  });
  it('rejects unknown decisions', () => {
    expect(validateReview('maybe', 'whatever note here')).not.toBeNull();
    expect(validateReview(null, '')).not.toBeNull();
  });
});

describe('isUuid', () => {
  it('accepts a uuid and rejects anything else', () => {
    expect(isUuid('2b3c1d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d')).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid("1' or '1'='1")).toBe(false);
    expect(isUuid(null)).toBe(false);
  });
});
