import { useEffect, useRef } from 'react';

/**
 * The ✎ in the header of an event box of *Ziel* and *Share* (Task-19), right of the folder button:
 * turns the box's title into an `EventNameField`. A `<button>`, so a press starts no drag and its
 * click opens nothing of the box around it. Disabled with the reason as its title while a run could
 * break by a rename.
 */
export function RenameButton({
  onStart,
  blocked,
}: {
  onStart: () => void;
  /** Why the folder may not be renamed now, or null. */
  blocked: string | null;
}): React.JSX.Element {
  const label = blocked ? `Umbenennen nicht möglich: ${blocked}` : 'Ordner umbenennen';
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onStart();
      }}
      disabled={blocked !== null}
      title={label}
      aria-label={label}
      data-testid="import-rename"
      className="flex-none w-7 h-7 flex items-center justify-center rounded-md text-gray-400 hover:text-gray-100 hover:bg-gray-700 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-400"
    >
      <span aria-hidden="true">✎</span>
    </button>
  );
}

/**
 * The box's title as a field holding the whole folder name (`YYYY-MM-DD - Event`), controlled by
 * the view, which shows its problem below the header. Enter submits; leaving the field cancels, but
 * not while the rename is on its way. Esc is the view's: its capture listener cancels the field
 * before it closes anything else.
 */
export function EventNameField({
  name,
  value,
  invalid,
  pending,
  onChange,
  onSubmit,
  onCancel,
}: {
  name: string;
  value: string;
  invalid: boolean;
  pending: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <input
      ref={input}
      type="text"
      value={value}
      readOnly={pending}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !pending) onSubmit();
      }}
      onBlur={() => {
        if (!pending) onCancel();
      }}
      spellCheck={false}
      autoComplete="off"
      aria-label={`Neuer Name für ${name}`}
      aria-invalid={invalid}
      data-testid="import-rename-field"
      className={`min-w-0 flex-1 h-7 px-2 rounded-md font-mono text-[13px] bg-gray-900 border ${
        invalid ? 'border-red-400' : 'border-gray-600'
      }`}
    />
  );
}
