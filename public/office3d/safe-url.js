// safe-url.js — URL checks shared by bridge.js and workscreen.js (classic script; tests load it through node:vm).
// The 3D view can be opened by anyone's link, so ?events= and file URLs that arrive in events are untrusted:
//   - ?events= must be a path on this same site (never another origin, never //host or /\host);
//   - a work-screen file link or image must be one of this server's job files: /api/jobs/<id>/files/<path>[?download=1].
(function (root) {
  const CTRL = /[\u0000- \u007f\\]/; // browsers drop tabs/newlines and treat \ as / — reject them outright
  /** same-origin path for EventSource, or null */
  function eventsPath(raw) {
    const s = String(raw || "");
    if (!s || CTRL.test(s) || !/^\/(?!\/)/.test(s)) return null;
    return s;
  }
  const JOB_FILE = /^\/api\/jobs\/[A-Za-z0-9._~%-]+\/files\/(?:[A-Za-z0-9._~%-]+\/)*[A-Za-z0-9._~%-]+$/;
  /** this server's job-file URL (no query/fragment, no .. segment), or null */
  function jobFileUrl(raw) {
    const s = String(raw || "");
    if (!JOB_FILE.test(s) || /(^|\/)\.\.?(\/|$)/.test(s)) return null;
    return s;
  }
  root.Office3DSafe = { eventsPath, jobFileUrl };
})(typeof window !== "undefined" ? window : globalThis);
