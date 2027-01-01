import { createBackendApplication } from "./app/application.js";
import { loadApplicationConfig } from "./app/config.js";

async function main(): Promise<void> {
  const config = loadApplicationConfig();
  const application = createBackendApplication({ config });
  let address: Awaited<ReturnType<typeof application.start>>;
  try { address = await application.start(); }
  catch (error) { await application.shutdown().catch(() => undefined); throw error; }
  if (config.logLevel !== "silent") process.stdout.write(`Kara backend listening on ${address.host}:${address.port}\n`);
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    if (config.logLevel !== "silent") process.stdout.write(`Kara backend shutting down (${signal}).\n`);
    try { await application.shutdown(); process.exitCode = 0; }
    catch { process.stderr.write("Kara backend shutdown failed.\n"); process.exitCode = 1; }
  };
  process.once("SIGINT", () => { void shutdown("SIGINT"); });
  process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
}

void main().catch(() => { process.stderr.write("Kara backend failed to start; check validated configuration and runtime logs.\n"); process.exitCode = 1; });
