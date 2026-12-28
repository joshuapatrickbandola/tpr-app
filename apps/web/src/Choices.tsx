import type { ReactNode } from 'react';

function Legend({ children, hint }: { children: ReactNode; hint?: string | undefined }) {
  return (
    <legend>
      {children} {hint && <small>{hint}</small>}
    </legend>
  );
}

interface PickOneProps<T> {
  question: string;
  hint?: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onPick: (value: T | null) => void;
  /** Lets a second tap clear the answer. */
  optional?: boolean;
  /** Short answers sit two to a row. */
  wide?: boolean;
}

export function PickOne<T extends string | number>({ question, hint, options, value, onPick, optional, wide }: PickOneProps<T>) {
  return (
    <fieldset>
      <Legend hint={hint ?? (optional ? 'Optional' : undefined)}>{question}</Legend>
      <div className={wide ? 'stack' : 'two'}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className="chip square"
            aria-pressed={value === o.value}
            onClick={() => onPick(optional && value === o.value ? null : o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

interface PickAnyProps {
  question: string;
  hint?: string;
  options: { id: number; label: string; disabled?: boolean }[];
  picked: number[];
  onToggle: (id: number) => void;
  children?: ReactNode;
}

export function PickAny({ question, hint, options, picked, onToggle, children }: PickAnyProps) {
  return (
    <fieldset>
      <Legend hint={hint}>{question}</Legend>
      <div className="chips">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            className="chip"
            aria-pressed={picked.includes(o.id)}
            disabled={o.disabled}
            onClick={() => onToggle(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

/** "All of it" and so on, with the position that gets stored. */
export function numbered(labels: readonly string[]): { value: number; label: string }[] {
  return labels.map((label, value) => ({ value, label }));
}
