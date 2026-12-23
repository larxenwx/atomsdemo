(() => {
  'use strict';

  if (window.atomsTelemetry) return;

  const endpoint = '/__atoms/telemetry';
  const maxQueue = 32;
  const maxDeclarations = 64;
  const maxErrorsPerCode = 5;
  const idPattern = /^[a-z][a-z0-9_-]{0,63}$/;
  const requestIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
  const releasePattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  const routePattern = /^(?:\/[a-zA-Z0-9_-]+|\/:[a-zA-Z][a-zA-Z0-9_]*)+$/;
  const apiPathPattern = /^(?:\/[a-zA-Z0-9_.-]+|\/:[a-zA-Z][a-zA-Z0-9_]*)+$/;
  let config;
  let consent = false;
  let listeners;
  let release;
  let vitalSegment;
  let timer;
  let inFlight;
  let lastPath;
  const queue = [];
  const errorCounts = { javascript_error: 0, unhandled_rejection: 0 };

  function artifactRelease() {
    const markers = document.querySelectorAll('meta[name="atoms-release"]');
    if (markers.length !== 1) return;
    const value = markers[0].getAttribute('content');
    if (value && releasePattern.test(value)) return value;
  }

  function sameOriginUrl(input) {
    if (typeof input !== 'string' || !input) return;
    try {
      const url = new URL(input, window.location.href);
      if (url.origin === window.location.origin && !url.username && !url.password) return url;
    } catch {
      // An invalid URL cannot identify a first-party endpoint.
    }
  }

  function normalizePath(pathname) {
    return pathname.replace(/\/+$/, '') || '/';
  }

  function compileRoute(input, pattern = routePattern) {
    if (typeof input !== 'string' || input.length > 120 || input[0] !== '/') return;
    const route = normalizePath(input);
    if (route === '/' ? input !== '/' : !pattern.test(route)) return;
    const segments = route.split('/');
    if (segments.some((segment) => segment === '.' || segment === '..')) return;
    const path = segments.map((segment) => segment.startsWith(':') ? '[^/]+' : segment.replace(/\./g, '\\.')).join('/');
    return { route, match: new RegExp(`^${path}$`) };
  }

  function declaredRoute(pathname) {
    const path = normalizePath(pathname);
    return config?.routes.find(({ match }) => match.test(path))?.route;
  }

  function declaredApiUrl(declared, input) {
    const url = declared && sameOriginUrl(input);
    if (!url) return false;
    const path = normalizePath(url.pathname);
    return path !== endpoint && declared.match.test(path);
  }

  function discardQueue() {
    queue.length = 0;
    inFlight?.abort();
  }

  function canSend() {
    if (!listeners || !queue.length) return false;
    if (artifactRelease() === release) return true;
    discardQueue();
    return false;
  }

  function schedule(delay = 0) {
    if (listeners && timer === undefined && queue.length && !inFlight) {
      timer = window.setTimeout(() => {
        timer = undefined;
        if (canSend() && !inFlight) void send(queue[0]);
      }, delay);
    }
  }

  async function send(job) {
    const request = new AbortController();
    inFlight = request;
    const timeout = window.setTimeout(() => request.abort(), 2500);
    let retry = false;

    try {
      const response = await window.fetch(new URL(endpoint, window.location.origin).href, {
        method: 'POST',
        body: job.body,
        headers: { 'Content-Type': 'application/json', 'X-Atoms-Artifact-Release': release },
        credentials: 'omit',
        mode: 'same-origin',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        keepalive: true,
        signal: request.signal,
      });
      retry = response.status === 429 || response.status >= 500;
      if (response.body) await response.body.cancel().catch(() => {});
    } catch {
      retry = true;
    } finally {
      window.clearTimeout(timeout);
      inFlight = undefined;
    }

    if (queue[0] !== job) {
      // Consent or configuration changed while the cancelled request was settling.
      schedule();
    } else if (retry && !job.retried) {
      job.retried = true;
      schedule(300);
    } else {
      queue.shift();
      schedule();
    }
  }

  function sendPendingOnExit() {
    window.clearTimeout(timer);
    timer = undefined;
    if (canSend() && !inFlight) void send(queue[0]);
  }

  function record(eventName, properties, route = declaredRoute(window.location.pathname)) {
    if (!listeners || !route || queue.length >= maxQueue || !window.crypto?.randomUUID) return;
    queue.push({
      body: JSON.stringify({
        schema_version: 1,
        event_id: window.crypto.randomUUID(),
        event_name: eventName,
        occurred_at: new Date().toISOString(),
        route,
        properties,
      }),
    });
    schedule();
  }

  function finishVitals() {
    const segment = vitalSegment;
    vitalSegment = undefined;
    segment?.finish();
  }

  function pageView() {
    if (!listeners || document.visibilityState !== 'visible') return;
    const path = normalizePath(window.location.pathname);
    const route = declaredRoute(path);
    if (vitalSegment?.path !== path) {
      finishVitals();
      if (route) vitalSegment = observeVitals(path, route);
    }
    if (lastPath === path) return;
    lastPath = path;
    record('page_view', {}, route);
  }

  function onPageExit() {
    finishVitals();
    sendPendingOnExit();
  }

  function onClick(event) {
    const name = event.target?.closest?.('[data-atoms-cta]')?.getAttribute('data-atoms-cta');
    if (config.ctas.has(name)) record('cta_click', { cta: name });
  }

  function recordError(code) {
    if (errorCounts[code] >= maxErrorsPerCode) return;
    errorCounts[code]++;
    record('client_error', { error_code: code });
  }

  function observeApi(name, input, operation) {
    const current = listeners;
    const declared = config?.apis.get(name);
    const route = declaredRoute(window.location.pathname);
    const observed = current && route && declaredApiUrl(declared, input);
    const startedAt = performance.now();

    function report(result, rejected = false) {
      if (!observed || listeners !== current) return;
      try {
        const response = rejected ? result?.response : result;
        // Axios and Fetch expose the final URL. Skip payload-only wrappers and
        // redirects outside the declared endpoint because attribution is unknown.
        if (!declaredApiUrl(declared, response?.url || response?.request?.responseURL)) return;
        const status = response?.status;
        if (!Number.isInteger(status) || status < 100 || status > 599) return;
        const properties = { api: name, outcome: status >= 200 && status < 300 ? 'success' : 'failure', status_code: status };
        const requestId = response?.headers?.get?.('x-request-id') ?? response?.headers?.['x-request-id'];
        if (typeof requestId === 'string' && requestIdPattern.test(requestId)) properties.request_id = requestId;
        const duration = Math.round(performance.now() - startedAt);
        if (Number.isFinite(duration) && duration >= 0 && duration <= 120000) properties.duration_ms = duration;
        record('api_result', properties, route);
      } catch {
        // Observability must not change the operation result.
      }
    }

    let result;
    try {
      result = operation();
    } catch (error) {
      report(error, true);
      throw error;
    }
    try {
      const then = result?.then;
      if (typeof then === 'function') {
        // Return the observed chain so the caller handles its rejection.
        return new Promise((resolve, reject) => then.call(result, resolve, reject)).then(
          (response) => { report(response); return response; },
          (error) => { report(error, true); throw error; },
        );
      }
      report(result);
    } catch {
      // An unreadable then property must not change the operation result.
    }
    return result;
  }

  function observeVitals(path, route) {
    const Observer = window.PerformanceObserver;
    if (!Observer) return;
    const startedAt = performance.now();
    const initialInteractions = performance.interactionCount;
    const observers = [];
    let lcp;
    let cls;
    let frame;
    let sessionValue = 0;
    let sessionStart;
    let previousShift;
    let slowest = [];

    function observe(type, read, options = {}) {
      if (!Observer.supportedEntryTypes?.includes(type)) return;
      const onEntries = (entries) => {
        for (const entry of entries) if (entry.startTime >= startedAt) read(entry);
      };
      try {
        const observer = new Observer((list) => onEntries(list.getEntries()));
        observer.observe({ type, ...options });
        observers.push({ observer, onEntries });
        return true;
      } catch {
        // Unsupported metrics remain absent.
      }
    }

    observe('largest-contentful-paint', (entry) => { lcp = entry.startTime; });
    const observesLayout = observe('layout-shift', (entry) => {
      if (entry.hadRecentInput) return;
      if (previousShift === undefined || entry.startTime - previousShift >= 1000 || entry.startTime - sessionStart >= 5000) {
        sessionStart = entry.startTime;
        sessionValue = 0;
      }
      previousShift = entry.startTime;
      sessionValue += entry.value;
      cls = Math.max(cls ?? 0, sessionValue);
    });
    if (observesLayout && window.requestAnimationFrame && window.cancelAnimationFrame) {
      // A visible rendering opportunity lets a segment with no shifts report zero.
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        if (document.visibilityState !== 'visible') return;
        frame = window.requestAnimationFrame(() => {
          frame = undefined;
          if (document.visibilityState === 'visible') cls ??= 0;
        });
      });
    }
    if (Number.isFinite(initialInteractions)) {
      observe('event', ({ interactionId, duration }) => {
        if (!interactionId) return;
        const previous = slowest.find((entry) => entry.id === interactionId);
        if (previous) previous.duration = Math.max(previous.duration, duration);
        else slowest.push({ id: interactionId, duration });
        slowest.sort((a, b) => b.duration - a.duration);
        slowest = slowest.slice(0, 10);
      }, { durationThreshold: 16 });
    }

    function cancelFrame() {
      if (frame === undefined) return;
      window.cancelAnimationFrame(frame);
      frame = undefined;
    }

    function finish() {
      cancelFrame();
      if (!observers.length) return;
      for (const { observer, onEntries } of observers.splice(0)) {
        onEntries(observer.takeRecords());
        observer.disconnect();
      }
      const interactionCount = performance.interactionCount - initialInteractions;
      const inp = interactionCount > 0 ? slowest[Math.min(slowest.length - 1, Math.floor(interactionCount / 50))]?.duration : undefined;
      for (const [metric, value] of [['LCP', lcp], ['CLS', cls], ['INP', inp]]) {
        if (Number.isFinite(value) && value >= 0) record('web_vital', { metric, value }, route);
      }
    }

    return {
      path,
      finish,
      discard() {
        cancelFrame();
        for (const { observer } of observers.splice(0)) observer.disconnect();
      },
    };
  }

  function restart() {
    listeners?.abort();
    listeners = undefined;
    vitalSegment?.discard();
    vitalSegment = undefined;
    discardQueue();
    window.clearTimeout(timer);
    timer = undefined;
    lastPath = undefined;
    if (!config?.enabled || !consent || !window.crypto?.randomUUID) return;
    release = artifactRelease();
    if (!release) return;

    listeners = new AbortController();
    const options = { signal: listeners.signal };
    document.addEventListener('click', onClick, { ...options, capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') pageView();
      else onPageExit();
    }, options);
    window.addEventListener('pageshow', pageView, options);
    window.addEventListener('pagehide', onPageExit, options);
    window.addEventListener('popstate', pageView, options);
    window.addEventListener('atoms:page-view', pageView, options);
    window.addEventListener('error', (event) => {
      if (sameOriginUrl(event.filename)) recordError('javascript_error');
    }, options);
    window.addEventListener('unhandledrejection', () => {
      recordError('unhandled_rejection');
    }, options);
    pageView();
  }

  window.atomsTelemetry = Object.freeze({
    configure(options) {
      const routes = Array.isArray(options?.routes) ? options.routes.slice(0, maxDeclarations).map((route) => compileRoute(route)).filter(Boolean) : [];
      const names = Array.isArray(options?.ctas) ? options.ctas.slice(0, maxDeclarations) : [];
      const ctas = new Set(names.filter((name) => typeof name === 'string' && idPattern.test(name)));
      const apis = new Map();
      for (const [name, path] of Object.entries(options?.apis ?? {}).slice(0, maxDeclarations)) {
        const declared = compileRoute(path, apiPathPattern);
        if (idPattern.test(name) && declared) apis.set(name, declared);
      }
      const enabled = options?.enabled === true;
      const signature = JSON.stringify([
        enabled, routes.map(({ route }) => route), [...ctas].sort(),
        [...apis].map(([name, { route }]) => [name, route]).sort(),
      ]);
      if (config?.signature === signature && (!enabled || !consent || artifactRelease() === release)) return;
      config = { enabled, routes, ctas, apis, signature };
      restart();
    },
    setConsent(granted) {
      if (consent === (granted === true)) return;
      consent = granted === true;
      restart();
    },
    pageView,
    observeApi,
  });
})();
