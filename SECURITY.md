# Security

## Reporting a concern

Use **Security → Report a vulnerability** on GitHub when private reporting is available. Include affected versions, impact and steps using a disposable chat. If private reporting is unavailable, ask [@nguyenDalex](https://github.com/nguyenDalex) for a private contact channel in a public issue. Keep the details private until a fix is available.

Remove prompts, chat content, account names, cookies, API keys, tokens, network addresses and screenshots containing personal information. Never attach a queue database, full server log or SillyTavern configuration.

## Operational boundaries

- Only run the setup command from your own trusted checkout on the server. The extension manager installs browser files. The local `server --configure` command can enable all server plugins. Review any other plugins first. Protect the configuration backup in `backups/` because it can contain secrets.
- Review this [server plugin](server/) before enabling it. It runs with SillyTavern’s filesystem permissions and wraps the chat save endpoint in memory. Use one SillyTavern process per data directory and keep native integrity checks enabled.
- Use a trusted local deployment. Protect the server, API and model endpoint from untrusted access. The worker uses the signed-in account’s session headers in memory to call SillyTavern over local HTTP.
- Jobs use the local custom model URL saved in SillyTavern at submission. Avoid putting secrets into prompts or request settings. The queue database stores prompts and unsaved replies in plaintext. Protect the host data volume and its backups.
- Chat safety depends on checking the target revision and verifying the final write. External writers, forced overwrites and simultaneous processes can bypass those safeguards. Back up chats before upgrading and test on disposable data.
- Check [compatibility](docs/usage.md#compatibility) before upgrading SillyTavern. Review changes to its save handler and generation API before widening the supported version range.
