/* Personal Health Profile: start-up */
(function () {
  const PHP = window.PHP;
  const A = (PHP.app = PHP.app || {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  /* ---------- Start ---------- */
  A.renderAll();
  const first = A.viewFromHash();
  if (first === 'log') A.goLog();
  else A.showView(first);
  A.protectStorage();
  PHP._debug = {
    get state() {
      return A.state;
    },
  };
})();
