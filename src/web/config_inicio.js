// Fetch public settings in parallel with app.js. Pages installs its local shim
// before this module runs. No account token is needed for the home screen.
export const initialConfig = fetch("/v1/config")
  .then(response => response.ok ? response.json() : null)
  .catch(() => null);
