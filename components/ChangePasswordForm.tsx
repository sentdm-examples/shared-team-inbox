'use client';

import { type FormEvent, useState } from 'react';
import { api } from '@/lib/client/api';
import { focusFirstInvalid, MIN_PASSWORD, passwordProblem } from '@/lib/client/guide';
import { useAction } from '@/lib/client/hooks';
import { ErrorNote } from './Feedback';
import { TextField } from './TextField';

export function ChangePasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [problems, setProblems] = useState<{ current?: string; next?: string }>({});
  const [done, setDone] = useState(false);
  const change = useAction();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setDone(false);
    const found = { ...(current === '' && { current: 'Enter your current password.' }), ...(passwordProblem(next) && { next: passwordProblem(next) }) };
    setProblems(found);
    if (found.current || found.next) return focusFirstInvalid(form);
    const result = await change.run(() => api('/api/session/password', { method: 'POST', body: { current, next } }));
    if (result.ok) {
      setCurrent('');
      setNext('');
      setDone(true);
    }
  };

  return (
    <form className="form" noValidate onSubmit={submit} aria-busy={change.pending}>
      <TextField label="Current password" type="password" autoComplete="current-password" reveal value={current} onChange={setCurrent} error={problems.current} />
      <TextField label="New password" type="password" autoComplete="new-password" reveal value={next} onChange={setNext} error={problems.next} hint={`At least ${MIN_PASSWORD} characters.`} />
      <ErrorNote error={change.error} />
      {done && (
        <div className="notice good" role="status">
          <strong>Password changed</strong>
          <span>Use the new password the next time you sign in.</span>
        </div>
      )}
      <div className="form-foot">
        <span />
        <button type="submit" className="btn btn-primary" disabled={change.pending}>
          {change.pending ? 'Saving' : 'Change my password'}
        </button>
      </div>
    </form>
  );
}
