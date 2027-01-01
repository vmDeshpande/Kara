# Installation

This guide installs the current Kara development workspaces: the TypeScript backend, the React/Vite desktop app, and optionally the local Kokoro TTS sidecar. Installation does not start the services by itself; use `npm run dev` or the independent scripts described below.

## Requirements

- Node.js 20 or newer and npm. The project was verified with Node.js 22.23.0; the root `engines` field requires Node.js 20 or newer.
- Git for cloning a repository.
- Python 3.11+ only for the Kokoro sidecar, which `npm run dev` starts. The installer tries `py -3.11` on Windows and falls back to an available Python 3. Backend/desktop-only runs do not need Python for Kokoro.
- A supported native build toolchain if `better-sqlite3` cannot download a matching prebuilt binary. The package contains a native Node addon; on Windows, a supported Visual Studio C++ Build Tools installation may be required.
- Ollama is optional and needed only to manually connect the Ollama adapter to a local Ollama service. Automated tests use mocks and require neither Ollama nor remote credentials.

## Install

```bash
git clone https://github.com/vmDeshpande/Kara
cd Kara
npm ci
```

If `package-lock.json` is unavailable, use `npm install` instead of `npm ci`.

For the complete local stack, install the optional Kokoro environment once:

```bash
npm run install:kokoro
```

This creates `kokoro_tts/.venv` and installs the pinned Python dependencies, including CPU PyTorch. It is idempotent; rerun it after changing `kokoro_tts/requirements.txt` or if the venv is missing. The first synthesis request may download Kokoro-82M weights into the local Hugging Face cache.

Create a local environment file from the tracked example when you want the convenience development startup:

```bash
copy .env.example .env
```

On PowerShell:

```powershell
Copy-Item .env.example .env
```

The backend reads the root `.env` in development through Node's `--env-file`. Production startup does not depend on it; provide environment variables through the process environment. Keep `.env` local and never commit it. `.env.example` is the tracked template.

## Verify

From the repository root:

```bash
npm run typecheck
npm test
npm run build
```

These checks do not require a running Ollama server, Kokoro sidecar, or provider credentials. The backend tests use mocked providers and in-memory or temporary SQLite databases.

After starting the stack, verify the important endpoints:

```powershell
Invoke-RestMethod http://127.0.0.1:4318/health
Invoke-RestMethod http://127.0.0.1:8765/health
```

The backend health response should report a ready database and the configured provider count. The Kokoro health response should report `ready: true` and the five female English voice IDs when the sidecar is installed and running.

## Native SQLite dependency

`@kara/backend` depends on `better-sqlite3`, which includes a native addon. A compatible prebuilt binary is normally installed by npm. If installation reports that no prebuilt binary is available, use a toolchain supported by `node-gyp`, then rerun `npm install`. Do not copy a native addon built for a different Node.js ABI into the workspace.

## Kokoro notes

- The sidecar binds to `127.0.0.1:8765` only and never exposes itself to the network.
- It runs on CPU by default and never selects CUDA. One pipeline and one model instance are loaded for the life of the process; requests are serialized.
- Kokoro is slower than real time on CPU for longer passages. See [Kokoro benchmarks and verification](../development/kokoro-benchmarks.md) for measured latency, RTF, memory, cold start, and Gemma 4 concurrency notes.
- If the sidecar is unavailable, the desktop falls back to browser SpeechSynthesis and switches back to Kokoro when the sidecar becomes healthy and Kokoro is preferred.

See [troubleshooting](troubleshooting.md) for Windows and CI notes, [development setup](development-setup.md) for the unified startup, and [database operations](../operations/database.md) for runtime behavior.