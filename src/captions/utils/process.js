import { spawn } from "node:child_process";

export class CommandError extends Error {
  constructor(message, { code, stderr = "" } = {}) {
    super(message);
    this.name = "CommandError";
    this.code = code;
    this.stderr = stderr;
  }
}

const TAIL_BYTES = 8000;

/**
 * Runs an external command (ffmpeg/whisper...) and returns {stdout, stderr}.
 * onStdoutLine / onStderrLine: called for every line while it runs (for progress and measuring).
 * Only the last part of the output is kept, to avoid exhausting the memory with huge logs.
 */
export function run(cmd, args, { cwd, onStdoutLine, onStderrLine } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true });
    } catch (err) {
      reject(new CommandError(`${cmd}: ${err.message}`, { code: err.code }));
      return;
    }

    let stdoutTail = "";
    let stderrTail = "";
    let outBuf = "";
    let errBuf = "";

    const feed = (chunk, which) => {
      const text = chunk.toString("utf8");
      if (which === "out") {
        stdoutTail = (stdoutTail + text).slice(-TAIL_BYTES);
        outBuf += text;
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop();
        if (onStdoutLine) lines.forEach(onStdoutLine);
      } else {
        stderrTail = (stderrTail + text).slice(-TAIL_BYTES);
        errBuf += text;
        const lines = errBuf.split(/\r?\n|\r/);
        errBuf = lines.pop();
        if (onStderrLine) lines.forEach(onStderrLine);
      }
    };

    child.stdout.on("data", (d) => feed(d, "out"));
    child.stderr.on("data", (d) => feed(d, "err"));
    child.on("error", (err) => {
      const msg = err.code === "ENOENT" ? `command not found: ${cmd}` : err.message;
      reject(new CommandError(msg, { code: err.code, stderr: stderrTail }));
    });
    child.on("close", (code) => {
      if (outBuf && onStdoutLine) onStdoutLine(outBuf);
      if (errBuf && onStderrLine) onStderrLine(errBuf);
      if (code === 0) resolve({ stdout: stdoutTail, stderr: stderrTail });
      else
        reject(
          new CommandError(`${cmd} exited with code ${code}\n${stderrTail.slice(-1500)}`, {
            code,
            stderr: stderrTail,
          })
        );
    });
  });
}
