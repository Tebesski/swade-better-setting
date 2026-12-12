// Share the current job between the sidebar and its popout. Replace it when an
// actor, a pool, a combatant's side, or a combat setting changes.
const jobs = new WeakMap();

export function cancelEncounterForecast(combat) {
  jobs.get(combat)?.cancel();
  jobs.delete(combat);
}

export function requestEncounterForecast(combat, sides, woundCap) {
  const signature = JSON.stringify([sides, woundCap]);
  const previous = jobs.get(combat);
  if (previous?.signature === signature) return previous.promise;
  cancelEncounterForecast(combat);
  let cancel;
  const promise = new Promise(resolve => {
    let worker, timeout, bootstrap;
    let settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      worker?.terminate();
      if (bootstrap) URL.revokeObjectURL(bootstrap);
      resolve(result);
    }
    cancel = () => finish(null);
    try {
      const entry = new URL("./encounter-worker.mjs", import.meta.url);
      if (globalThis.location && entry.origin !== globalThis.location.origin) {
        // Forge can serve our module from its CDN. The worker entry must be
        // same-origin, but a module worker can import the CORS-enabled script.
        bootstrap = URL.createObjectURL(new Blob(
          [`import ${JSON.stringify(entry.href)};`], {type: "text/javascript"}
        ));
      }
      worker = new Worker(bootstrap ?? entry, {type: "module"});
      worker.onmessage = event => finish(event.data);
      worker.onerror = cancel;
      worker.onmessageerror = cancel;
      timeout = setTimeout(cancel, 10000);
      worker.postMessage({sides, woundCap});
    } catch { cancel(); }
  });
  const job = {signature, promise, cancel};
  jobs.set(combat, job);
  // A transient failure must not make this roster permanently unforecastable.
  void promise.then(result => {
    if (!result && jobs.get(combat) === job) jobs.delete(combat);
  });
  return promise;
}
