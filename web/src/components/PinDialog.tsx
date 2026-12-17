import { useEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  title: string;
  /** Texto que explica qué se firma: aparece arriba del PIN. */
  children?: ReactNode;
  confirmLabel?: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: (pin: string) => void;
  onCancel: () => void;
}

/** Firma electrónica: el usuario confirma cada captura, corrección o firma con su PIN. */
export function PinDialog({ title, children, confirmLabel = 'Firmar', busy, error, onConfirm, onCancel }: Props) {
  const [pin, setPin] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <form
        className="modal"
        onSubmit={(e) => {
          e.preventDefault();
          if (pin.length >= 4) onConfirm(pin);
        }}
      >
        <h2>{title}</h2>
        {children}
        <label className="field">
          <span className="label">Tu PIN de firma</span>
          <input
            ref={ref}
            className="input pin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={12}
            value={pin}
            onChange={(e) => setPin(e.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" className="secondary" onClick={onCancel} disabled={busy}>Cancelar</button>
          <button type="submit" disabled={busy || pin.length < 4}>{busy ? 'Firmando…' : confirmLabel}</button>
        </div>
      </form>
    </div>
  );
}
