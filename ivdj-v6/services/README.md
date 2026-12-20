<!-- SPDX-License-Identifier: MIT -->
# iVDJ v6 service integration

The static demo is still usable without a service. These operations are opt-in
and make no startup requests beyond the app's own static assets. The Node
service can serve the same UI at / or /ivdj-v6/ and owns the /api/ivdj/ routes.
Set IVDJ_ORIGIN to the exact public HTTPS origin (or a loopback HTTP origin for
local development). Serve behind TLS for remote use. IVDJ_BIND defaults to
127.0.0.1; a container can bind 0.0.0.0 while exposing only a localhost host port
or a trusted HTTPS reverse proxy. No CORS origins are enabled.

## Configuration

- IVDJ_PORT (8080 default) and IVDJ_ORIGIN (http://localhost:8080 by default).
- IVDJ_ACCOUNTS_FILE points to a private file mounted outside the public tree,
  with shape { "username": { "salt": "...", "hash": "...", "rooms":
  { "room": "owner" } } }. Use the exported passwordRecord helper in
  accounts.mjs to create a fresh salt/hash offline from a strong passphrase.
  Room role mappings are configured only server-side. There is no public
  sign-up or room-enrolment endpoint. Use a separate testing account file
  containing only disposable credentials.
- IVDJ_ANTHROPIC_KEY_FILE points to a server-only mounted secret. It is not
  a web asset or part of the image. Missing key: AI proxy gives 503 after
  authentication. IVDJ_AI_MODELS is a comma-separated model allowlist.
  No model URL, preconfigured headers or provider credential is browser input.
- Explicit Firebase opt-in needs project ID, Firebase web API key, and an
  existing Firebase Email/Password account on each client. A Firebase web
  API key identifies the project; it does not authorize Firestore access.
  Deploy firestore.rules to your own project separately; the supplied
  firebase.json runs local Auth/Firestore emulators only and is not a
  production deployment command. Client password and ID tokens are not
  placed in localStorage by the adapter. Explicit sign-in is repeated each
  page load. SDK assets are loaded from the pinned gstatic version on
  opt-in. Production CSP must allow the official SDK/API destinations;
  loopback emulator origins are for developer test policy only.

## Semantics and limits

- AI inputs/outputs are not retained in this service. Requests use one
  in-flight call per user, a ten-calls/minute user limit, a finite response
  cap, and a 20-second upstream timeout. Close the browser request or sign out
  to cancel a pending provider request when transport supports cancellation.
  This does not retract data a provider already received. Provider terms
  and retention apply separately.
- Room updates are scalar key/value changes; arrival order on one server
  chooses the winner. Each accepted edit publishes the entire resulting
  snapshot with its increasing version and the recipient's role. Reconnect
  replaces the local view with a fresh snapshot; offline edits are explicitly
  rejected rather than presented as saved. The relay is single-instance and
  in memory. A restart drops transient room state and invalidates sessions.
  Viewer state mutations are checked on the server, not only in the UI.
  The browser must render values as text and must not put them in HTML.
- Firestore patterns belong to the authenticated UID. Writes replace the
  specified record via compare-and-set. A conflicting edit returns the current
  revision without overwriting it. A normal pattern deletion advances its
  revision as a tombstone. Transactions do not report offline success:
  retry after reconnect, preserving the originally observed revision. The
  client uses memory cache instead of shared disk cache between accounts.
- Authenticated service data export returns only the caller's live
  contributions, not other users' contributions. Deletion removes those
  live contributions and invalidates all the caller's service sessions.
  Persistent bootstrap account configuration, the separate Firebase Auth
  account, and already-received copies on other clients are not deleted by
  this API. Use eraseSync for a cloud-pattern purge, then disableSync.
  Firebase account/device credentials must be removed at the identity provider
  when requested; concurrent other devices should sign out before erasure.

## Local tests

From this directory: npm ci, npm test, npm run gate:sync. The Firebase
test uses the demo-ivdj project under localhost and requires Java and an
emulator download on the first run. Upstream AI tests use in-process mock
responses, not a real provider. No server is published by these commands.
