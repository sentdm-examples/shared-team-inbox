'use client';

import { type FormEvent, useId, useState } from 'react';
import { api } from '@/lib/client/api';
import { absoluteTime } from '@/lib/client/format';
import { focusFirstInvalid, MIN_PASSWORD, passwordProblem } from '@/lib/client/guide';
import { useAction, useLoad } from '@/lib/client/hooks';
import type { Role, TeamList, UserView } from '@/lib/client/types';
import { ChangePasswordForm } from './ChangePasswordForm';
import { ConfirmDialog } from './ConfirmDialog';
import { Empty, ErrorNote, Loading } from './Feedback';
import { Section } from './Layout';
import { Pill } from './Pill';
import { TextField } from './TextField';

const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', agent: 'Agent' };

function RoleSelect({ label, value, onChange, disabled }: { label: string; value: Role; onChange: (role: Role) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as Role)}>
        <option value="agent">Agent</option>
        <option value="admin">Admin</option>
      </select>
    </div>
  );
}

function AddPersonForm({ onAdded }: { onAdded: () => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<Role>('agent');
  const [password, setPassword] = useState('');
  const [problems, setProblems] = useState<{ username?: string; displayName?: string; password?: string }>({});
  const [added, setAdded] = useState('');
  const create = useAction();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setAdded('');
    const found = {
      ...(username.trim() === '' && { username: 'Enter a username.' }),
      ...(displayName.trim() === '' && { displayName: 'Enter the name to show.' }),
      ...(passwordProblem(password) && { password: passwordProblem(password) }),
    };
    setProblems(found);
    if (found.username || found.displayName || found.password) return focusFirstInvalid(form);
    const result = await create.run(() => api<UserView>('/api/team', { method: 'POST', body: { username: username.trim(), displayName: displayName.trim(), role, password } }));
    if (result.ok) {
      setAdded(`${result.value.displayName} was added. Give them the username and the password.`);
      setUsername('');
      setDisplayName('');
      setPassword('');
      setRole('agent');
      onAdded();
    }
  };

  return (
    <form className="form" noValidate onSubmit={submit} aria-busy={create.pending}>
      <TextField label="Username" value={username} onChange={setUsername} error={problems.username} autoComplete="off" />
      <TextField label="Name to show" value={displayName} onChange={setDisplayName} error={problems.displayName} autoComplete="off" />
      <RoleSelect label="Role" value={role} onChange={setRole} />
      <TextField label="Starting password" type="password" reveal autoComplete="new-password" value={password} onChange={setPassword} error={problems.password} hint={`At least ${MIN_PASSWORD} characters. The person can change it after signing in.`} />
      <ErrorNote error={create.error} />
      {added !== '' && (
        <div className="notice good" role="status">
          <strong>Person added</strong>
          <span>{added}</span>
        </div>
      )}
      <div className="form-foot">
        <span />
        <button type="submit" className="btn btn-primary" disabled={create.pending}>
          {create.pending ? 'Adding' : 'Add person'}
        </button>
      </div>
    </form>
  );
}

export function TeamView({ me }: { me: UserView }) {
  const team = useLoad<TeamList>('/api/team');
  const change = useAction();
  const reset = useAction();
  const [resetting, setResetting] = useState<UserView | null>(null);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const isAdmin = me.role === 'admin';

  const patch = async (user: UserView, body: { role?: Role; active?: boolean }) => {
    const result = await change.run(() => api<UserView>(`/api/team/${user.id}`, { method: 'PATCH', body }));
    if (result.ok) await team.reload();
  };

  const openReset = (user: UserView) => {
    reset.clear();
    setPassword('');
    setProblem(undefined);
    setResetting(user);
  };

  const confirmReset = async () => {
    if (!resetting) return;
    const found = passwordProblem(password);
    setProblem(found);
    if (found) return;
    const result = await reset.run(() => api<UserView>(`/api/team/${resetting.id}`, { method: 'PATCH', body: { password } }));
    if (result.ok) setResetting(null);
  };

  return (
    <>
      <Section id="people" title="People" hint={isAdmin ? 'Deactivated people cannot sign in. Their notes and sent messages stay.' : undefined}>
        {team.loading && <Loading label="Loading the team" />}
        {!team.loading && team.data === null && (
          <div className="stack">
            <ErrorNote error={team.error} />
            <div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void team.reload()}>
                Try again
              </button>
            </div>
          </div>
        )}
        {team.data && team.data.users.length === 0 && <Empty title="No people yet">Add the first person below.</Empty>}
        {team.data && team.data.users.length > 0 && (
          <div className="stack">
            <ErrorNote error={change.error} />
            <ul className="people" data-testid="people">
              {team.data.users.map((user) => (
                <li key={user.id} className={`person${user.active ? '' : ' inactive'}`}>
                  <div className="person-main">
                    <strong>
                      {user.displayName}
                      {user.id === me.id && <span className="muted"> (you)</span>}
                    </strong>
                    <span className="mono">{user.username}</span>
                    <span className="muted">Added {absoluteTime(user.createdAt)}</span>
                  </div>
                  <div className="person-state">
                    <Pill text={ROLE_LABEL[user.role]} tone={user.role === 'admin' ? 'info' : ''} />
                    <Pill text={user.active ? 'Active' : 'Deactivated'} tone={user.active ? 'good' : 'warn'} />
                  </div>
                  {isAdmin && (
                    <div className="person-actions">
                      <label className="inline-select">
                        <span className="sr-only">Role of {user.displayName}</span>
                        <select value={user.role} disabled={change.pending} onChange={(event) => void patch(user, { role: event.target.value as Role })}>
                          <option value="agent">Agent</option>
                          <option value="admin">Admin</option>
                        </select>
                      </label>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={change.pending} onClick={() => void patch(user, { active: !user.active })}>
                        {user.active ? 'Deactivate' : 'Reactivate'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => openReset(user)}>
                        Reset password
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      {isAdmin && (
        <Section id="add" title="Add a person">
          <AddPersonForm onAdded={() => void team.reload()} />
        </Section>
      )}

      <Section id="password" title="Change my password">
        <ChangePasswordForm />
      </Section>

      <ConfirmDialog
        open={resetting !== null}
        title={`Reset the password of ${resetting?.displayName ?? ''}`}
        confirmLabel="Set password"
        pending={reset.pending}
        error={reset.error}
        onConfirm={() => void confirmReset()}
        onClose={() => setResetting(null)}
      >
        <p>Choose a new password and tell the person. Their current password stops working.</p>
        <TextField label="New password" type="password" reveal autoComplete="new-password" value={password} onChange={setPassword} error={problem} hint={`At least ${MIN_PASSWORD} characters.`} />
      </ConfirmDialog>
    </>
  );
}
