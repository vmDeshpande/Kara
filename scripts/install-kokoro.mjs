import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const venvDir = join(root, "kokoro_tts", ".venv");
const requirements = join(root, "kokoro_tts", "requirements.txt");

function findPython() {
  const candidates = process.platform === "win32"
    ? [["py", "-3.11"], ["python", "-3.11"], ["python3.11"], ["python"]]
    : [["python3.11"], ["python3"]];
  for (const [command, ...args] of candidates) {
    const result = spawnSync(command, [...args, "--version"], { encoding: "utf8" });
    if (result.status === 0) return { command, args };
  }
  throw new Error("Python 3.11+ was not found. Install Python 3.11+ and try again.");
}

const python = findPython();
if (!existsSync(venvDir)) {
  const created = spawnSync(python.command, [...python.args, "-m", "venv", venvDir], { stdio: "inherit" });
  if (created.status !== 0) process.exit(created.status ?? 1);
}

const pip = process.platform === "win32" ? join(venvDir, "Scripts", "pip.exe") : join(venvDir, "bin", "pip");
const install = spawn(pip, ["install", "-r", requirements], { cwd: root, stdio: "inherit" });
install.on("exit", (code) => process.exit(code ?? 1));