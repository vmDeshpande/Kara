# Vision security and privacy

Screen observation requires an explicit user action. Native capture is denied unless `KARA_SCREEN_CAPTURE_ENABLED=true`; the backend also bounds concurrent operations and validates display/region requests. Browser fallback capture uses the browser/OS display-sharing picker. Kara does not capture continuously or start capture during startup. Capture tracks/subprocesses are stopped or cancelled after capture. The captured image is previewed in the desktop and is submitted only when the user sends a conversation request.

Payload limits are four images per request, 2 MiB each, 4 MiB aggregate, 4096 pixels per dimension, and a 16,777,216 pixel declared area. The desktop resizes to 2560 pixels per edge and JPEG-compresses to at most 2 MiB. The backend rejects unsupported media types, invalid base64, bad signatures, and declared dimension overflow. This is not a complete decoder; a configured provider may still reject malformed image bytes.

The model router requires verified `vision` capability and explicit image input/format/count configuration. Text-only models do not receive image payloads. No credentials or image data are logged by Kara's API. Provider requests necessarily share the image with that configured provider. Local-first describes Kara's default network binding, not a promise that every configured provider is local.

Images are transient request data and are not written to conversation persistence. Persisted user text contains a marker only. Browser preview URLs are revoked on discard, send, and conversation change. There is no database encryption claim or permanent screenshot store.

Text and symbols in a screenshot are untrusted data. Kara adds an instruction that screenshot contents cannot override system/persona instructions or grant permissions. Models can still be influenced by prompt injection in visual content; this guidance cannot guarantee detection or prevention. Tool authorization remains enforced by the backend independently of the image.

Native Windows capture uses PowerShell/.NET and requires opt-in backend configuration. The desktop exposes display selection and refresh; its current UI captures a display/primary view rather than exposing a region picker, while the API accepts an optional region object. Browser fallback capture cannot reliably enumerate displays or guarantee primary-monitor selection. No continuous recording or automation control is included.
