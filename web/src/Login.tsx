import { useState } from 'react';
import { ApiError, logIn } from './api';

export function Login({ notice, onDone }: { notice: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState(notice);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await logIn(password);
      onDone();
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : 'Terjadi kesalahan. Coba lagi.');
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form aria-label="Masuk" onSubmit={(event) => { event.preventDefault(); if (!busy) void submit(); }}>
        <h2>Masuk</h2>
        {error && <p className="problem" role="alert">{error}</p>}
        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <button type="submit" className="primary" aria-disabled={busy}>{busy ? 'Sedang masuk…' : 'Masuk'}</button>
      </form>
    </main>
  );
}
