import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { spawn } from "node:child_process";
import process from "node:process";
import { Buffer } from "node:buffer";

const [parentNamespace, command, ...args] = process.argv.slice(2);
// Only the child of our shell init in a new PID namespace may broadcast signals.
// The status/control descriptors are not inherited by the task payload.
try {
  const namespace = fs.readlinkSync("/proc/self/ns/pid");
  if (
    process.ppid !== 1 ||
    !/^pid:\[\d+\]$/u.test(parentNamespace ?? "") ||
    namespace === parentNamespace ||
    fs.readlinkSync("/proc/1/ns/pid") !== namespace ||
    fs.readlinkSync("/proc/1/exe") !== fs.realpathSync("/bin/sh")
  )
    process.exit(125);
} catch {
  process.exit(125);
}
const report = (value) => {
  try {
    const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(3, bytes, offset);
      if (written <= 0) break;
      offset += written;
    }
  } catch {
    /* Parent loss still requires namespace teardown. */
  }
};
const stop = (signal) => {
  try {
    process.kill(-1, signal);
  } catch {
    /* No surviving descendants. */
  }
};
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
const control = new net.Socket({ fd: 4, readable: true, writable: false });
let pending = "";
control.on("data", (chunk) => {
  pending += chunk.toString("utf8");
  if (pending.length > 2048) {
    stop("SIGTERM");
    control.destroy();
    return;
  }
  let newline;
  while ((newline = pending.indexOf("\n")) >= 0) {
    const line = pending.slice(0, newline);
    pending = pending.slice(newline + 1);
    try {
      const value = JSON.parse(line);
      if (value.signal === "SIGTERM" || value.signal === "SIGINT") stop(value.signal);
    } catch {
      stop("SIGTERM");
    }
  }
});
control.on("error", () => {
  /* Parent death is also covered by --die-with-parent. */
});
if (!command) {
  report({ type: "result", spawned: false, errorCode: "EINVAL", code: null, signal: null });
  process.exit(125);
}
let child;
try {
  child = spawn(command, args, { stdio: ["inherit", "inherit", "inherit", "ignore", "ignore"] });
} catch {
  report({ type: "result", spawned: false, errorCode: "EINVAL", code: null, signal: null });
  process.exit(125);
}
let reported = false;
child.once("spawn", () => report({ type: "started" }));
child.once("error", (error) => {
  if (reported) return;
  reported = true;
  report({
    type: "result",
    spawned: false,
    errorCode: typeof error.code === "string" ? error.code : "UNKNOWN",
    code: null,
    signal: null,
  });
  process.exit(125);
});
child.once("exit", (code, signal) => {
  if (reported) return;
  reported = true;
  report({ type: "result", spawned: true, code, signal });
  // The shell init waits for this status supervisor. Init exit then terminates
  // remaining descendants in the kernel, including detached process groups.
  process.exit(code ?? 128 + (os.constants.signals[signal] ?? 1));
});
