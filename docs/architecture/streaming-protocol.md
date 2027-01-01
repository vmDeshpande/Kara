# WebSocket streaming protocol v1

Connect to `ws://127.0.0.1:4318/api/v1/stream` (or the configured host/path). The server accepts JSON text frames. Compression is disabled and payload bytes are bounded by `KARA_WS_MAX_PAYLOAD_BYTES`.

Send a conversation message:

```json
{"version":1,"type":"conversation.send","requestId":"request_1234","conversationId":"<conversation-id>","content":"Calculate 5 plus 7."}
```

Cancel an active request on that connection:

```json
{"version":1,"type":"conversation.cancel","requestId":"request_1234"}
```

Server events include `conversation.started`, `assistant.delta`, `tool.call.started`, `approval.required`, `tool.execution.status`, `tool.result.available`, `assistant.completed`, `error`, and `cancelled`. Every response event includes `version`, `requestId`, and `conversationId`; turn and tool events also include their IDs where relevant.

```json
{"version":1,"type":"assistant.delta","requestId":"request_1234","conversationId":"<conversation-id>","turnId":"<turn-id>","text":"The result is "}
```

Tool-call arguments and provider event objects are not sent to clients. Tool results are sent as structured data after runtime validation. A client receives events only on the socket that submitted the request. Client disconnect aborts the conversation stream. Request IDs cannot be reused during the process lifetime; there is no replay or resume after reconnect or restart.
