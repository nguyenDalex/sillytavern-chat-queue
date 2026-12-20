# Security

## Reporting a concern

Use **Security → Report a vulnerability** on GitHub when private reporting is available. Include affected versions, impact and steps using a disposable chat. If private reporting is unavailable, ask [@nguyenDalex](https://github.com/nguyenDalex) for a private contact channel in a public issue. Keep the details private until a fix is available.

Remove prompts, chat content, account names, cookies, API keys, tokens, network addresses and screenshots containing personal information. Never attach a queue database, full server log or SillyTavern configuration.

## Operational boundaries

- Only run the setup command from your own trusted checkout on the server. The extension manager installs browser files. The local `server --configure` command can enable all server plugins. Review any other plugins first. Configuration backups can contain secrets. Protect `backups/` for Standard and `config/.chat-queue-backups/` for Docker Compose.
- Review this [server plugin](server/) before enabling it. It runs with SillyTavern’s filesystem permissions and wraps the chat save endpoint in memory. Use one SillyTavern process per data directory and keep native integrity checks enabled.
- Use a trusted local deployment. Protect the server, API and model endpoint from untrusted access. The worker uses the signed-in account’s session headers in memory to call SillyTavern over local HTTP.
- Jobs use the local custom model URL saved in SillyTavern at submission. Avoid putting secrets into prompts or request settings. The queue database stores prompts and unsaved replies in plaintext. Protect the host data volume and its backups. See [storage and access](docs/usage.md#storage-and-access) for recovery deadlines and manual cleanup. Removing queue records does not erase external copies or guarantee forensic erasure.
- Chat safety depends on checking the target revision and verifying the final write. External writers, forced overwrites and simultaneous processes can bypass those safeguards. Back up chats before upgrading and test on disposable data.
- Check [compatibility](docs/usage.md#compatibility) before upgrading SillyTavern. Review changes to its save handler and generation API before widening the supported version range.

## Model network access

The server checks the submitted URL against the signed-in profile’s saved Custom URL before looking up any service name. The queue keeps that URL with the job. For [private IPv4 and Docker service connections](docs/usage.md#model-connections), it checks all resolved addresses on submission and again for each model list request, generation, swipe and retry. Every result must be in an [RFC 1918 range](https://www.rfc-editor.org/rfc/rfc1918). The address used for a request is fixed for that request. A later request can use a new private address after a service restarts.

Automatic outage checks use the captured connection and the same model list route as diagnostics. They send no chat messages or generation requests. The server keeps hold details on waiting jobs and discards them when the hold ends. Pausing the queue suspends checks. A retry must still pass the signed-in account, job state, chat revision and recovery checks. Diagnostic reports include aggregate failure counts by category.

For private IPv4 and Docker service connections, the plugin opens a temporary listener on `127.0.0.1` with a random, single-use path. SillyTavern builds the request and applies the model credential. The listener accepts only the expected model operation, forwards it to the checked IP through the server’s HTTP agent and blocks redirects. SillyTavern cookies and CSRF headers stay on the server. Existing loopback and `host.docker.internal` connections continue through SillyTavern’s normal route.

Use only trusted models, DNS and networks. HTTP is unencrypted and private addresses can be reassigned. A single-label name may also resolve through your system’s DNS search list. Chat Queue cannot verify that a name belongs to a specific container. On shared servers, restrict outbound traffic to trusted models with SillyTavern’s `privateAddressWhitelist` and host network controls. A saved URL alone does not establish trust. LAN and service requests are unavailable when SillyTavern’s outgoing request proxy is enabled.

## Setup and recovery

Chat Queue applies selected zero-trust principles. It does not provide a sandbox or a guarantee that downloaded code is safe. SillyTavern gives server plugins the host process’s permissions. Review both components and run SillyTavern under a dedicated account with limited file access where possible.

- **Separate permissions.** The setup window calls the authenticated health endpoint. It cannot install server code, edit configuration or restart the service. The server owner runs a local installer. A browser extension update does not replace the installed plugin.
- **Check before writing.** The installer lists proposed changes, requires an affirmative answer, and repeats its checks after approval. The optional `--configure` step checks for other plugins before turning on the shared switch. Review the installer itself before running it, even for a dry run.
- **Docker Compose.** Guided configuration accepts the stock application path and startup layout. It verifies the expected link, checks the mounted directories and edits the regular file at `/home/node/app/config/config.yaml`. Keep the host mounts private and use a trusted account. Custom layouts require manual review.
- **Protect recovery data.** Keep the backups directory outside public folders and writable only by the server owner. The installer records the previous runtime files and fingerprints the resulting file contents. It refuses rollback on unexpected changes. The backup checksum helps detect corruption. Anyone able to replace the record could also replace its checksum.
- **Know the limits.** Releases are unsigned. These checks cannot authenticate the publisher, prevent a compromised installer from bypassing its own checks or undo changes to chat data. Keep independent backups.
