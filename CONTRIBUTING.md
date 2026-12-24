# Contributing to SillyTavern Chat Queue

Please follow the [code of conduct](CODE_OF_CONDUCT.md) in issues, reviews and discussions.

Work outside a live SillyTavern data directory. Use Node.js 22.13+ on the 22.x line, 24.x or 26.x. Run `npm test` from the repository root. Unit tests use temporary directories and mock models. They need no package installation or credentials.

## Before opening a pull request

- Keep the change focused. Add a regression test for each bug fix.
- Use ES modules, four spaces and single quotes.
- Test UI changes on desktop and a narrow screen. Use fictional chats and report the Node.js and SillyTavern versions.
- Exclude credentials, chat files, logs, settings and databases from commits and reports. [Report security concerns privately](SECURITY.md#reporting-a-concern).
- Contributions use the [project license](LICENSE).

## Maintaining the extension

Keep runtime files at the top level of each component so the installer includes them. Use root-relative imports for SillyTavern and relative imports within Chat Queue.

Extension Manager loads `client/index.js` from the root manifest. Standalone installs use `client/manifest.json` and its adjacent `index.js`. Keep both manifests, `package.json`, `client/report.js` and `server/health.mjs` on the same version.

| Task | Start here |
| --- | --- |
| Browser actions, polling and prompt capture | `client/index.js`, `client/integration.js`, `client/prompt.js` |
| Slash commands and Quick Replies | `client/commands.js`, `test/commands.test.mjs` |
| Group selection and speaker context | `client/groups.js`, `client/group-order.js`, `client/group-options.js`, `server/group.mjs` |
| Indicator placement and dropdown | `client/placement.js`, `client/floating.js`, `client/panel-position.js` |
| Controls, layout and input | `client/state.js`, `client/panel.js`, `client/list.js`, `client/dom.js`, `client/input.js` |
| Installation | `client/setup.js`, `client/setup-plan.js`, `install.mjs`, `configure.mjs` |
| Routes, scheduling and persistence | `server/index.mjs`, `server/queue.mjs`, `server/store.mjs`, `server/retention.mjs` |
| Model requests and response parsing | `server/model.mjs`, `server/endpoint.mjs`, `server/relay.mjs`, `server/reply.mjs` |
| Outages and recovery | `server/protection.mjs`, `server/failures.mjs`, `server/retry.mjs`, `client/recovery.js` |
| Chat integrity and verified writes | `server/chat-files.mjs`, `server/chat.mjs` |

Preserve the save sequence. Record the result in SQLite before writing the chat. On restart, recheck jobs in `saving` and move `running` jobs to `interrupted` for explicit retry. After the final verified save, remove message text. History retains metadata only when enabled.

## Verification

### Browser regression tests

Use Git, Node.js 24 and a clean SillyTavern 1.19.1 checkout with dependencies installed. The [CI workflow](.github/workflows/test.yml) pins the revision. Run these commands from the Chat Queue repository.

```sh
npm ci --prefix test/browser --ignore-scripts
test/browser/node_modules/.bin/playwright install chromium --only-shell
ST_DIR="/path/to/clean/SillyTavern" npm run test:browser
```

Tests run in a temporary copy with a fresh profile, fictional chats and a local model simulator. They cover installation, mobile input, swipes, all four group activation strategies, scheduling, outage recovery and saves after Chromium exits.

For screenshots, set `CAPTURE_DIR` to an existing scratch directory. Captures use 2× density. Link to the full PNG or embed it at half its pixel width.

### Manual check

1. Pause the queue. Add one message in each of two disposable chats and reverse their order.
2. Resume and close all browser tabs during the first generation.
3. Before reopening, verify that the jobs ran in order and each chat contains one new user and assistant pair sharing a job ID.
4. Reopen SillyTavern. Check that each history row opens the correct chat. In a disposable profile, clear history and confirm the chat files stay unchanged.
