import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const venvPython = process.platform === "win32"
  ? join(root, "kokoro_tts", ".venv", "Scripts", "python.exe")
  : join(root, "kokoro_tts", ".venv", "bin", "python");

if (!existsSync(venvPython)) {
  console.error("Kokoro runtime is not installed. Run: npm run install:kokoro");
  process.exit(1);
}

const child = spawn(venvPython, ["-m", "uvicorn", "kokoro_tts.server:app", "--host", "127.0.0.1", "--port", "8765", "--workers", "1"], {
  cwd: root,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  if (signal) process.exit(1);
  process.exit(code ?? 0);
});