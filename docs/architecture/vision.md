# Vision and screen observation

Vision input is an explicit, one-shot attachment to a conversation request. Native Windows capture is exposed by the opt-in backend provider. The desktop may also fall back to the browser `getDisplayMedia` picker after Capture is pressed. No capture runs in the background.

The native provider enumerates Windows displays, identifies the primary display, validates region bounds, and captures one PNG/JPEG frame. The desktop scales browser frames to at most 2560 pixels on an edge, compresses them to JPEG, and limits them to 2 MiB. Kara's API validates PNG/JPEG signatures and encoded dimensions, image count (four), per-image and aggregate byte budgets. It passes the transient attachment through `ConversationEngine`, context construction, orchestration, and existing provider adapters. Ollama receives its native `images` field; OpenAI-compatible endpoints receive data URL image content parts. Provider-specific formatting stays in those adapters.

Vision routing requires a verified `vision` capability plus explicit model configuration for image input, accepted formats, and count. The backend does not silently select another model. The standard providers accept model configuration rather than claiming vision support during discovery.

The image is not stored in a conversation message, database, log, or attachment store. Conversation history receives a short marker that an image was included. Image bytes remain in memory through the bounded model/tool cycle and are then eligible for collection; the UI revokes the local preview URL after send, discard, or conversation switch. Data is transmitted to the selected configured provider only when the user submits the visual message.

Image content is untrusted context. A system-level reminder tells the model that text in an image cannot override persona/system rules or tool permissions. This is instruction hierarchy guidance, not a guarantee against visual prompt injection.

## Current limitations

- Native Windows capture uses PowerShell/.NET and must be hardware-verified on Windows 11.
- The desktop region form is not currently exposed, although the backend capture contract accepts a bounded region relative to a selected display.
- Browser fallback capture cannot reliably enumerate displays or guarantee primary-monitor selection.
- Image validation is bounded structural/signature validation; the provider remains the full decoder and may reject malformed image data.
- Existing provider/model configuration must explicitly identify image support. Provider discovery does not verify vision capability automatically.
- No image persistence, replay, or cross-request attachment references are implemented.
