# Installation

This guide installs the current Kara development workspaces. The backend services are libraries/modules at this point; installation does not start a finished assistant or HTTP API.

## Requirements

- Node.js 20 or newer and npm.
- Git for cloning a repository.
- Python 3, `make`, and a C++ compiler may be needed to compile `better-sqlite3` when no matching prebuilt native binary is available. CI installs these on Ubuntu.
- Ollama is optional and needed only to manually connect the Ollama adapter to a local Ollama service.

## Install

```bash
git clone <repository-url>
cd Kara
npm ci
```

The owner has not yet provided a public repository URL. In a source archive without `package-lock.json`, use `npm install`.

Run the validation commands:

```bash
npm run typecheck
npm test
npm run build
```

No provider credentials or running inference server are required by the automated tests.

## Native SQLite dependency

`@kara/backend` depends on `better-sqlite3`, which includes a native addon. A compatible prebuilt binary is normally installed by npm. If installation reports that no prebuilt binary is available, use a toolchain supported by `node-gyp`, then rerun `npm install`. Do not copy a native addon built for a different Node.js ABI into the workspace.

See [troubleshooting](troubleshooting.md) for Windows and CI notes and [database operations](../operations/database.md) for runtime behavior.
