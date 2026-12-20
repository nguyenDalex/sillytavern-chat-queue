# Contributing to SillyTavern Chat Queue

Use Node.js 22 (22.13 or newer), 24 or 26. Clone or extract the project outside a live SillyTavern data directory. Run `npm test` from the root. No model, API key, account or package installation is needed for the unit suite.

## Before opening a pull request

- Keep changes focused and include a regression test for a bug fix.
- Use ES modules, four spaces, single quotes and the existing formatting style.
- Include the SillyTavern and Node versions used for live checks. For UI changes, check a narrow screen and a desktop viewport. Use synthetic chat data.
- Keep credentials, chat files, logs, settings and the queue database out of reports and commits. Follow [the security policy](SECURITY.md) for sensitive findings.
- Contributions are provided under the [project license](LICENSE).

## Maintaining the extension

The browser and server load their modules directly. Keep source files in the top level of each component so the installer picks them up. The manager reads the root manifest and loads `client/index.js`. The ZIP installer copies `client/manifest.json` and loads `index.js` beside it. Keep both manifests in sync. Use root-relative paths for SillyTavern modules and relative paths for this extension’s own modules.

| Area | Where to make changes |
| --- | --- |
| Requests and polling | `client/index.js` coordinates actions. A new action invalidates older poll responses. |
| SillyTavern integration | `client/integration.js` captures settings, opens chats and reloads saved replies. `client/prompt.js` isolates the temporary user turn during a dry run. |
| Queue display | `client/state.js` derives counts, positions, progress and read eligibility. `panel.js`, `list.js` and `dialogs.js` render controls. `dom.js` holds shared elements. |
| Input | `client/input.js` handles Enter, mobile input and composition. `client/drag.js` manages pointer gestures. |
| Setup | `client/setup.js` shows the guide. `client/setup-plan.js` chooses safe command text and checks readiness. `install.mjs` copies components and `configure.mjs` handles the opt-in configuration change. |
| Server and storage | `server/index.mjs` authenticates requests. `server/queue.mjs` owns scheduling, editor holds, retries and recovery. `server/store.mjs` owns SQL and the fields returned in queue lists. |
| Model and chat files | `server/model.mjs` validates requests and parses replies. `server/endpoint.mjs` checks addresses and `server/relay.mjs` forwards private-network requests to a fixed IP. `server/chat.mjs` checks revisions, coordinates native saves and verifies the written pair. |

Keep the save sequence intact. The worker records the finished reply in SQLite before writing to the chat. On restart, a job in `saving` resumes at the file check. A job in `running` becomes `interrupted` and waits for an explicit retry. A verified save releases the stored reply and leaves the history preview.

## Verification

Run `npm test` to check keyboard handling, queue summaries, read eligibility, prompt cleanup, file integrity, save coordination, recovery, account isolation, request capture, stream parsing and scheduling. The tests use isolated temporary directories and fake model calls.

For a live check, pause the queue, stage one message in each of two disposable chats and reverse the order. Close other SillyTavern sessions, resume and close the final tab during the first generation. Check both chat files and the SQLite state before reopening. Each chat should contain one new user and assistant pair sharing a job ID. The second generation should start after the first finishes. Reopen the circle and verify both saved rows open their respective conversations. If history contains only disposable entries, compare chat file hashes before and after clearing the list.

## Browser regression tests

Use Node 24 and a clean SillyTavern 1.19.1 checkout with its dependencies installed. The browser workflow pins the exact revision. From this repository, run

```sh
npm ci --prefix test/browser --ignore-scripts
test/browser/node_modules/.bin/playwright install chromium --only-shell
ST_DIR="/path/to/clean/SillyTavern" npm run test:browser
```

The tests install the queue in a temporary copy with fictional characters, a local mock model and a fresh profile. They cover desktop Enter, touch controls, a simulated mobile keyboard event, diagnostics and recovery. They verify saved chats after Chromium exits, native swipes, pause and history.

The manager tests require Git and redirect the test server’s clone to a disposable local repository. They cover both installation scopes, configuration safeguards, clipboard fallback, a server restart and a real queued turn. Set `CAPTURE_DIR` to an existing scratch directory to capture the interface at 2× pixel density. Keep the original CSS width when embedding a capture in the guide and link the full PNG. Playwright is only a test dependency.
