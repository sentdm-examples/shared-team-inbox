'use client';

import { type FormEvent, useState } from 'react';
import { api } from '@/lib/client/api';
import { focusFirstInvalid, safeNext } from '@/lib/client/guide';
import { useAction } from '@/lib/client/hooks';
import { ErrorNote } from './Feedback';
import { RollButton } from './Roll';
import { TextField } from './TextField';

export function SignInForm({ expired = false, next }: { expired?: boolean; next?: string }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [problems, setProblems] = useState<{ username?: string; password?: string }>({});
  const login = useAction();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const found = {
      ...(username.trim() === '' && { username: 'Enter your username.' }),
      ...(password === '' && { password: 'Enter your password.' }),
    };
    setProblems(found);
    if (found.username || found.password) return focusFirstInvalid(form);
    const result = await login.run(() => api('/api/session/login', { method: 'POST', body: { username: username.trim(), password } }));
    if (result.ok) window.location.href = safeNext(next);
  };

  return (
    <form className="form" noValidate onSubmit={submit} aria-busy={login.pending}>
      {expired && (
        <div className="notice" role="status">
          <strong>Your session ended</strong>
          <span>Sign in again to continue.</span>
        </div>
      )}
      <TextField label="Username" autoComplete="username" value={username} onChange={setUsername} error={problems.username} />
      <TextField label="Password" type="password" autoComplete="current-password" reveal value={password} onChange={setPassword} error={problems.password} />
      <ErrorNote error={login.error} />
      <div className="form-foot">
        <span className="muted">Ask an admin if you have no account.</span>
        <RollButton type="submit" className="btn-primary" text="Sign in" disabled={login.pending} />
      </div>
    </form>
  );
}
