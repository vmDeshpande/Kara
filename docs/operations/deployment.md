# Deployment and composition status

Kara does not yet define a production deployment target or a runnable full application. `backend/src/index.ts` re-exports modules; the backend package's dev script runs a watcher, but no Express listener, REST routes, WebSocket server, authentication layer, process health endpoint, or centralized shutdown composition is implemented. The desktop is an empty React shell.

The current backend components can be composed programmatically. A future application should:

- Load and validate environment/configuration before opening providers/databases.
- Keep secrets out of source and logs.
- Open repositories and providers explicitly and unwind them in reverse order on shutdown.
- Expose only an intentional API contract to the desktop.
- Define authentication/authorization and local network binding before exposing a server.
- Preserve existing SQLite files and back them up before schema upgrades.
- Treat plugins as trusted in-process code until actual isolation is designed.

The GitHub workflow checks source on Ubuntu with Node 20. It is CI, not a deployment workflow. No deployment secrets, target, domain, or public repository URL are configured.
