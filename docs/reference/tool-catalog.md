# Tool Catalog — Milestone 19

All tools are registered through `ToolRegistry`, validated with Zod, checked by the permission policy, and executed through `ToolExecutionRuntime`. They inherit the runtime's timeout, cancellation, concurrency, input/output byte limits, approval lifecycle, and persistence.

## Tools

| Tool | Purpose | Permissions | Retry safety | Side effects |
|---|---|---|---|---|
| `read_file` | Read bounded UTF-8 text | `filesystem:read` | safe | no |
| `write_file` | Create/overwrite a text file | `filesystem:write` | unsafe | yes |
| `list_directory` | List directory entries | `filesystem:read` | safe | no |
| `search_files` | Search file names by glob/substring | `filesystem:read` | safe | no |
| `create_directory` | Create a directory | `filesystem:write` | safe | yes |
| `delete_file` | Delete one file | `filesystem:delete` | unsafe | yes |
| `web_search` | Search through an external provider | `web:search` | safe | no |
| `open_url` | Fetch an HTTP(S) page | `web:read` | safe | no |
| `read_webpage` | Extract text from an HTTP(S) page | `web:read` | safe | no |
| `browser_open` | Open a URL in the controlled browser | `browser:navigate` | unsafe | yes |
| `browser_navigate` | Navigate the browser page | `browser:navigate` | unsafe | yes |
| `browser_click` | Click a CSS selector | `browser:click` | unsafe | yes |
| `browser_type` | Type into a CSS selector | `browser:type` | unsafe | yes |
| `browser_screenshot` | Capture the browser page | `browser:capture` | safe | no |
| `open_application` | Launch an allowlisted app | `desktop:launch` | unsafe | yes |
| `get_running_processes` | List bounded running processes | `desktop:processes` | safe | no |
| `close_application` | Close an allowlisted app | `desktop:close` | unsafe | yes |
| `get_displays` | Enumerate displays | `screen:capture` | safe | no |
| `capture_screen` | Capture a display/primary | `screen:capture` | safe | no |
| `capture_region` | Capture a validated display region | `screen:capture` | safe | no |

Every tool carries optional metadata: `sideEffects`, `idempotent`, `retrySafety` (`safe`/`unsafe`/`unknown`), `timeoutMs`, `maxOutputBytes`, `concurrencyKey`, and `requiredModelCapabilities`. Retry safety is not inferred from permissions.

## Configuration

Filesystem roots are absolute paths separated by commas or semicolons:

```bash
KARA_FILESYSTEM_ALLOWED_ROOTS=C:\Users\VEDANT\Documents;C:\Projects
```

No default roots are configured. When empty, filesystem tools return an unavailable error instead of exposing the system.

Desktop apps are configured by identifier:

```bash
KARA_ALLOWED_APPLICATIONS_JSON={"notepad":{"command":"C:\\Windows\\notepad.exe","processName":"notepad.exe"},"calc":{"command":"C:\\Windows\\System32\\calc.exe","processName":"calc.exe"}}
```

Only listed commands and (when declared) launch arguments are accepted. There is no shell interpolation. `close_application` requires an approval at the runtime layer and only uses the configured image name.

Web search uses LangSearch by default when `KARA_LANGSEARCH_API_KEY` is set. `KARA_LANGSEARCH_ENDPOINT` defaults to `https://api.langsearch.com/v1/web-search` and can be overridden for a compatible endpoint; requests use Bearer authentication and support count (1-50), text length, freshness, and domain filters. If LangSearch is not configured, the explicit `KARA_WEB_SEARCH_PROVIDER=mock` fixture with `KARA_WEB_SEARCH_MOCK_JSON` is used, then the legacy `KARA_WEB_SEARCH_ENDPOINT` plus `KARA_WEB_SEARCH_API_KEY` provider. Missing configuration produces an unavailable result; no results are fabricated.

Screen capture requires `KARA_SCREEN_CAPTURE_ENABLED=true` and uses the existing `WindowsScreenCaptureProvider` and `ScreenCaptureService`. Tool results carry the image payload in memory. The conversation engine attaches images only to vision-capable models and adds a text-only note for text-only models. Persistence stores the serialized tool result without base64 image data plus image count/byte metadata, and the per-turn transient store is cleared on completion, failure, cancellation, or turn end. Image limits are 8 MB per image, 4 images per turn, and 16 MB total per turn.

## Browser

The browser tools use a real Puppeteer session service. Puppeteer 26.3.0 is a backend dependency, and `createBuiltinToolRegistry` defaults to `PuppeteerBrowserService` when no service is injected. The service reuses one browser/page session, retries navigation, validates CSS selectors, waits for element visibility, clicks/types, captures viewport or full-page screenshots bounded by `maxDimension`/`maxBytes`, blocks non-HTTP(S), private, link-local, and metadata targets by default, and disposes on shutdown. `browser_open`, `browser_navigate`, `browser_click`, and `browser_type` require the corresponding browser permissions; clicks and types also require runtime approval. Screenshots return an in-memory image that the engine attaches to vision-capable models and strips before persistence. Install a browser binary with `npx puppeteer browsers install chrome` or point `PUPPETEER_EXECUTABLE_PATH` at an existing Chrome/Chromium. No arbitrary Puppeteer APIs, JavaScript evaluation, or debugger access are exposed.

## Transient images

Tool outputs may contain `images` (or the legacy `image` field) as PNG/JPEG data URIs with width/height. `TransientImageStore` keeps them in memory keyed by conversation, turn, and tool call, bounded to 8 MB per image, 4 images per turn, and 16 MB total per turn. Streamed `tool_result` events and persisted tool messages contain text-only serialized results; image parts are attached only to the in-memory request for a vision-capable model. Text-only models receive `[Image result omitted: the active model does not support vision.]` and no image parts. The store is cleared on success, failure, cancellation, or turn end, and base64 image data is never written to SQLite or conversation history.

## Security

- Paths are canonicalized with `realpath` and re-checked against permitted roots before every operation; symlink/junction escapes are rejected.
- File reads are bounded by size and optional `maxBytes`; listings/search results are bounded.
- Web requests are HTTP(S) only, reject embedded credentials, follow redirects manually, revalidate every hop against private/link-local/internal addresses, enforce a 2 MB response limit and 10 second timeout.
- Webpage and browser content are untrusted data and cannot override system instructions.
- Desktop launches use `spawn`/validated executables from an allowlist, never a shell.
- Secrets are read from environment variables and are not returned in tool output or logs.

## Limitations

- Desktop integration is Windows-first; other platforms return an unsupported-platform error.
- Browser automation requires a downloadable/installable Chrome or Chromium binary; managed browser download behavior is environment-specific.
- Full-page screenshot limits, browser session lifecycle, and real Puppeteer approvals are covered by the service and runtime tests, but large pages and constrained CI environments may still hit the configured size/time limits.
- This milestone does not add a separate multi-step orchestration engine; tools are ready for it.