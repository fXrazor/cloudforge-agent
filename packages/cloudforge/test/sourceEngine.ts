import path from "node:path"

const cli = path.resolve(import.meta.dirname, "../../cli")

export function sourceEngine(env: NodeJS.ProcessEnv = {}) {
  return {
    command: [process.execPath, "run", "--cwd", cli, "src/index.ts"] as const,
    // Each test discards its isolated cache. Writing hundreds of unused entries can stall Windows startup.
    base: { ...process.env, ...env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
  }
}
