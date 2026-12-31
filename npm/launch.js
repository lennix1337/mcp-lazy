#!/usr/bin/env node
const path = require("node:path");
const { spawn } = require("node:child_process");

const build = {
  "linux x64": "mcp-lazy-linux-x86_64",
  "linux arm64": "mcp-lazy-linux-arm64",
  "win32 x64": "mcp-lazy-windows-x86_64.exe",
}[`${process.platform} ${process.arch}`];
if (!build) {
  console.error(`mcp-lazy has no build for ${process.platform} ${process.arch}`);
  process.exit(1);
}
const program = path.join(__dirname, "bin", build);
const args = process.argv.slice(2);

if (process.platform !== "win32" && process.execve) {
  // The program takes the place of this Node process, so only the program stays in memory.
  process.execve(program, [program, ...args]);
}
const child = spawn(program, args, { stdio: "inherit", windowsHide: true });
child.on("error", (error) => {
  console.error(`mcp-lazy could not start: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    // The Windows console sends Ctrl+C to the program too, and kill() there would end it before it stops its server.
    if (process.platform !== "win32") child.kill(signal);
  });
}
