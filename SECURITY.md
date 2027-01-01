# Security Policy

## Supported versions

No public releases have been made and no version support window is defined. Until a release policy exists, report vulnerabilities affecting the current default development state.

## Reporting a vulnerability

Please use GitHub's **Report a vulnerability** action in the repository's Security tab to create a private Security Advisory. The repository owner should enable private vulnerability reporting in repository settings. There is no security email address or other private reporting endpoint configured in this project. If private advisories are unavailable, contact a repository owner privately through a channel they have published; avoid posting exploit details in a public issue.

Include, where possible:

- Affected component, version/commit, and environment.
- Impact and realistic attack prerequisites.
- Minimal reproduction steps or proof of concept.
- Relevant logs with secrets and personal data removed.
- Any known mitigation.

The owner/maintainers should acknowledge the report privately, validate impact, coordinate a fix and disclosure timeline with the reporter, and publish an advisory after users can act on the fix. This repository does not yet promise response-time targets.

## Security boundaries and limitations

- Plugins execute inside the backend process. They are not isolated processes.
- Plugin permission declarations and allowlists are policy checks, not operating-system sandboxing. A malicious or compromised plugin can access capabilities available to its process.
- Timeouts do not guarantee termination of arbitrary plugin code that ignores cancellation.
- SQLite files are not encrypted automatically. Protect database files and backups using appropriate operating-system access controls.
- Memory credential screening rejects some credential-like inputs; it is input screening, not a guarantee that secrets cannot be stored.
- Provider endpoints can be local or remote. Trust the configured endpoint, protect its credentials, and consider the network and TLS configuration appropriate to the deployment.
- Native and browser screen capture require explicit user action. Native capture is additionally denied unless `KARA_SCREEN_CAPTURE_ENABLED=true`; screenshots remain untrusted visual context and are not persisted or logged.
- Microphone recording requires explicit user action and is not always-listening. Browser recognition/synthesis providers vary in where processing occurs. Optional remote voice providers receive audio/text only through explicit configured endpoints.
- Workflow steps use existing tool permissions and one-shot approvals. Scheduled execution cannot reuse approval for unrelated operations. Reminder/workflow records are persisted and need operating-system protection.
- Workflow steps use existing tool permissions and one-shot approvals. Scheduled execution cannot reuse approval for unrelated operations. Reminder/workflow records and proposals are persisted and need operating-system protection. Natural-language workflow/reminder text is untrusted; confirmation revalidates all proposed tools/inputs/limits and is never inferred from model text. Interrupted side effects are not automatically replayed; acknowledgment disables the workflow and safe rerun requires reviewable steps.
- Active model selection persists only a model ID and cannot bypass vision/text capability routing. It is a routing preference, not a per-conversation override or credential store. Provider endpoints and models remain part of the local trust boundary.
- Kokoro synthesis runs in a separate localhost, CPU-only sidecar and does not send text to a cloud TTS service. Desktop voice preferences are localStorage state; audio/transcripts are transient and are not stored in SQLite. Browser recognition/synthesis or an optional OpenAI-compatible voice provider may send data externally when configured. Auto-speak only speaks completed assistant text and is disabled by explicit user choice when turned off.
- OpenAI-compatible API keys must be supplied through injected configuration or an environment variable. Never commit real credentials or include them in issue reports.
- Dependencies, including native SQLite bindings, can contain vulnerabilities. Report a suspected dependency issue privately and include the affected package and lockfile context.

Do not include API keys, access tokens, passwords, private conversation data, or database files in logs, test fixtures, or reports.
