'use client';

import { useActionState } from 'react';
import { saveProfile, submitProfile, type FormState } from './actions';

export interface ProfileFormValues {
  headline: string;
  bio: string;
  skills: string;
  years: string;
  rate: string;
  github: string;
  linkedin: string;
}

const initialState: FormState = { ok: false, message: '' };

export default function ProfileForm({
  values,
  editable,
  hasSavedProfile,
}: {
  values: ProfileFormValues;
  editable: boolean;
  hasSavedProfile: boolean;
}) {
  const [saveState, saveAction, savePending] = useActionState(saveProfile, initialState);
  const [submitState, submitAction, submitPending] = useActionState(submitProfile, initialState);

  return (
    <div>
      <form action={saveAction}>
        <fieldset disabled={!editable || savePending}>
          <p>
            <label>
              Headline (10 to 120 characters)
              <br />
              <input name="headline" defaultValue={values.headline} maxLength={120} size={60} />
            </label>
          </p>
          <p>
            <label>
              Bio (50 to 2000 characters)
              <br />
              <textarea name="bio" defaultValue={values.bio} maxLength={2000} rows={6} cols={60} />
            </label>
          </p>
          <p>
            <label>
              Skills (separate with commas, up to 20)
              <br />
              <input name="skills" defaultValue={values.skills} size={60} />
            </label>
          </p>
          <p>
            <label>
              Years of experience{' '}
              <input name="years" defaultValue={values.years} inputMode="numeric" size={4} />
            </label>
          </p>
          <p>
            <label>
              Hourly rate in INR (100 to 50000){' '}
              <input name="rate" defaultValue={values.rate} inputMode="numeric" size={8} />
            </label>
          </p>
          <p>
            <label>
              GitHub link
              <br />
              <input
                name="github"
                defaultValue={values.github}
                placeholder="https://github.com/your-name"
                size={60}
              />
            </label>
          </p>
          <p>
            <label>
              LinkedIn link
              <br />
              <input
                name="linkedin"
                defaultValue={values.linkedin}
                placeholder="https://www.linkedin.com/in/your-name"
                size={60}
              />
            </label>
          </p>
          <button type="submit">{savePending ? 'Saving...' : 'Save draft'}</button>
        </fieldset>
      </form>
      {saveState.message ? (
        <p role={saveState.ok ? 'status' : 'alert'}>{saveState.message}</p>
      ) : null}

      {editable ? (
        <form action={submitAction}>
          <p>
            Submit when your draft is saved and complete. You cannot edit it while it is in review.
          </p>
          <button type="submit" disabled={submitPending || !hasSavedProfile}>
            {submitPending ? 'Submitting...' : 'Submit for review'}
          </button>
          {submitState.message ? (
            <p role={submitState.ok ? 'status' : 'alert'}>{submitState.message}</p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
