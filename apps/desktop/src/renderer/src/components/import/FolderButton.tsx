import { openFolderLabel } from '../../lib/file-manager';

/**
 * The small folder button in a box's header (Task-18): opens the box's folder in the system's file
 * manager. A `<button>`, so a press on it starts no drag (`useSessionDrag` skips buttons), and its
 * click goes no further, so it opens no picker or preview of the box around it. It stands at the
 * header's right end, before *Vorschau* on a session box.
 */
export function FolderButton({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  const label = openFolderLabel();
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      title={label}
      aria-label={label}
      data-testid="import-open-folder"
      className="ml-auto flex-none w-7 h-7 flex items-center justify-center rounded-md text-gray-400 hover:text-gray-100 hover:bg-gray-700"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 6h6l2 2h10v11H3zM14 11h4v4M18 11l-6 6" />
      </svg>
    </button>
  );
}
