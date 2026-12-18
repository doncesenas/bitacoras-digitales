import { useState } from 'react';
import { api, session, type User } from '../api';

export function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="login">
      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ token: string; user: User }>('/api/login', { method: 'POST', body: { email, pin } });
            session.save(r.token, r.user);
            onLogin(r.user);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <img src="/icon.svg" alt="" width={56} height={56} />
        <h1>Bitácoras Digitales</h1>
        <label className="field">
          <span className="label">Correo</span>
          <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span className="label">PIN</span>
          <input className="input" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} required minLength={4} />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        <p className="hint">Demostración (PIN 1234): ana@demo.lab analista, sergio@demo.lab gerente de Residuos, carla@demo.lab calidad de laboratorio, patricia@demo.lab jefa de laboratorio.</p>
      </form>
    </div>
  );
}
