// managed by the flow -- an update replaces this file
export const NAME_HINT = 'Enter or click away saves · Esc leaves';

const fieldKey = (lane) => `lane-name:${lane}`;
const buttonKey = (lane) => `lane-rename:${lane}`;

export const nameToSend = (value, current) => (String(value ?? '').trim() === String(current ?? '').trim() ? null : value);

export function laneNamer(send) {
  let naming = null;

  function end(lane, current, { save, focus }) {
    if (naming?.lane !== lane) return { redraw: false, focus: null };
    const name = save ? nameToSend(naming.value, current) : null;
    naming = null;
    if (name !== null) send(lane, name);
    return { redraw: true, focus };
  }

  return {
    get naming() {
      return naming;
    },
    start(lane, current) {
      const value = current ?? '';
      naming = { lane, value, caret: value.length };
      return { redraw: true, focus: fieldKey(lane) };
    },
    type(lane, value, caret) {
      if (naming?.lane !== lane) return;
      naming.value = value;
      naming.caret = caret ?? value.length;
    },
    enter: (lane, current) => end(lane, current, { save: true, focus: buttonKey(lane) }),
    escape: (lane, current) => end(lane, current, { save: false, focus: buttonKey(lane) }),
    leave(lane, current, { connected, focused }) {
      if (!connected || focused) return { redraw: false, focus: null };
      return end(lane, current, { save: true, focus: null });
    },
  };
}
