// managed by the flow -- an update replaces this file
export function latest(work) {
  let running = null;
  let next = null;
  const call = () => {
    if (!running) {
      running = work().finally(() => {
        running = null;
      });
      return running;
    }
    next ??= running
      .catch(() => {})
      .then(() => {
        next = null;
        return call();
      });
    return next;
  };
  return call;
}
