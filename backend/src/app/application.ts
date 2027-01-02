import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { BackendApplicationConfig } from "./config.js";
import { composeBackendServices, type CompositionDependencies } from "./compose.js";
import type { BackendServices } from "./services.js";
import { createHttpApplication, type ApiLogger } from "../api/http.js";
import { ConversationWebSocketServer } from "../api/websocket.js";

export interface BackendApplicationOptions { readonly config: BackendApplicationConfig; readonly dependencies?: CompositionDependencies; readonly logger?: ApiLogger; readonly services?: BackendServices; }

/** Owns transport and component lifetimes without moving business rules out of their services. */
export class BackendApplication {
  readonly services: BackendServices;
  readonly httpApp;
  readonly websocket: ConversationWebSocketServer;
  #server: Server | undefined;
  #closing = false;
  #shutdownPromise: Promise<void> | undefined;
  constructor(private readonly options: BackendApplicationOptions) {
    this.services = options.services ?? composeBackendServices(options.config, options.dependencies);
    this.httpApp = createHttpApplication(this.services, options.config, options.logger ?? loggerFor(options.config.logLevel), () => this.#closing);
    this.websocket = new ConversationWebSocketServer(this.services, options.config);
  }
  async start(): Promise<{ readonly host: string; readonly port: number }> {
    if (this.#closing) throw new Error("Backend application is shutting down.");
    if (this.#server) return this.address();
    const server = createServer(this.httpApp);
    this.websocket.attach(server);
    this.#server = server;
    try { await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => { server.off("listening", onListening); reject(error); };
      const onListening = () => { server.off("error", onError); resolve(); };
      server.once("error", onError); server.once("listening", onListening); server.listen(this.options.config.port, this.options.config.host);
    }); } catch (error) { this.#server = undefined; throw error; }
    return this.address();
  }
  shutdown(): Promise<void> {
    if (this.#shutdownPromise) return this.#shutdownPromise;
    this.#shutdownPromise = this.performShutdown();
    return this.#shutdownPromise;
  }
  private async performShutdown(): Promise<void> {
    this.#closing = true;
    (this.httpApp.locals.cancelActiveRequests as (() => void) | undefined)?.();
    await this.websocket.close(1500);
    if (this.#server?.listening) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => { this.#server?.closeAllConnections(); finish(); }, 2_000);
        this.#server?.close(finish);
      });
    }
    const failures: Error[] = [];
    try { this.services.workflows.stop(); } catch { failures.push(new Error("Workflow scheduler shutdown failed.")); }
    try { await this.services.voiceProviders.dispose(); } catch { failures.push(new Error("Voice provider cleanup failed.")); }
    try { await this.services.browserService.dispose(); } catch { failures.push(new Error("Browser cleanup failed.")); }
    try { await this.services.scheduler.shutdown(); } catch { failures.push(new Error("Model scheduler shutdown failed.")); }
    for (const provider of this.services.providers.list()) {
      try { await this.services.providers.unregister(provider.id); }
      catch { failures.push(new Error("Provider cleanup failed.")); }
    }
    try { this.services.database.close(); } catch { failures.push(new Error("Database cleanup failed.")); }
    this.#server = undefined;
    if (failures.length) throw new AggregateError(failures, "Backend shutdown completed with resource cleanup failures.");
  }
  private address(): { host: string; port: number } {
    const address = this.#server?.address();
    if (!address || typeof address === "string") throw new Error("Backend server is not listening.");
    return { host: address.address, port: (address as AddressInfo).port };
  }
}

export function createBackendApplication(options: BackendApplicationOptions): BackendApplication { return new BackendApplication(options); }

function loggerFor(level: BackendApplicationConfig["logLevel"]): ApiLogger {
  const ranks = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };
  return {
    ...(ranks[level] >= ranks.info ? { info: (message, fields) => console.info(message, fields) } : {}),
    ...(ranks[level] >= ranks.warn ? { warn: (message, fields) => console.warn(message, fields) } : {}),
    ...(ranks[level] >= ranks.error ? { error: (message, fields) => console.error(message, fields) } : {}),
  };
}
