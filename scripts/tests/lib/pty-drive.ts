// pty-drive.ts — run one command on a POSIX pseudo-terminal, answer its consent questions in turn, and report how it ended (spec 0334
// R11). A terminal is the only place where Ctrl-C and Ctrl-D reach a prompt as the keys a user presses, and where the bytes the
// flow writes are what the user sees, so the consent tests that need them go through here. The driver is a short Python program run
// with `python3 -I`, which uses its pty module; it reads nothing from the working directory. Windows has no such pty here, so the
// callers skip there and say so.

import { spawn } from "node:child_process";
import os from "node:os";

/** One answer of the terminal, given to the next `[y/N]` question: `y`, `n`, Enter, Ctrl-D (end of input) or Ctrl-C. */
export type Answer = "y" | "n" | "" | "EOF" | "INT";

/**
 * One typed input, sent once the output holds `after` past the previous step: the questions of spec 0335 (the checklist, the consent) carry
 * no `[y/N]`, so the driver waits for their text. `keys` is the bytes typed: `"1\n"`, `"\u0004"` (Ctrl-D), `"\u0003"` (Ctrl-C).
 */
export interface PtyStep {
  readonly after: string;
  readonly keys: string;
}

export interface PtySpec {
  /** The program and its arguments; the first is an absolute path. */
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly answers: readonly Answer[];
  /** The steps answered in order, after the `answers` of `[y/N]` questions; a step waits for its text to appear (spec 0335 R2, R5). */
  readonly steps?: readonly PtyStep[];
  /** A file whose appearance sends SIGINT to the whole process group, as a terminal does on Ctrl-C during the work of a run. */
  readonly interruptWhen?: string;
  readonly timeoutMs: number;
}

export interface PtyResult {
  readonly status: number | null;
  readonly signal: string | null;
  /** The `[y/N]` questions the terminal showed. */
  readonly prompts: number;
  readonly timedOut: boolean;
  /** Everything the terminal received, as written: escape sequences and all. */
  readonly transcript: Buffer;
}

/** The driver, run as `python3 -I -c <PROGRAM> <spec-as-json>`; it prints one JSON line with the result. */
const PROGRAM = `
import base64, json, os, pty, select, signal, sys, time
spec = json.loads(sys.argv[1])
pid, fd = pty.fork()
if pid == 0:
    os.chdir(spec["cwd"])
    os.execvpe(spec["argv"][0], spec["argv"], spec["env"])
keys = {"y": b"y\\n", "n": b"n\\n", "": b"\\n", "EOF": b"\\x04", "INT": b"\\x03"}
answers = list(spec["answers"])
steps = list(spec.get("steps") or [])
step_index = 0
step_from = 0
marker = spec.get("interruptWhen")
transcript = bytearray()
prompts = 0
sent = False
timed_out = False
deadline = time.time() + spec["timeoutMs"] / 1000.0
while True:
    if marker and not sent and os.path.exists(marker):
        os.killpg(pid, signal.SIGINT)
        sent = True
    if time.time() > deadline:
        timed_out = True
        os.killpg(pid, signal.SIGKILL)
        break
    ready, _, _ = select.select([fd], [], [], 0.05)
    if not ready:
        continue
    try:
        data = os.read(fd, 65536)
    except OSError:
        data = b""
    if not data:
        break
    transcript += data
    while transcript.count(b"[y/N]") > prompts:
        prompts += 1
        answer = answers.pop(0) if answers else ""
        os.write(fd, keys[answer])
    while step_index < len(steps):
        text = steps[step_index]["after"].encode()
        found = transcript.find(text, step_from)
        if found < 0:
            break
        step_from = found + len(text)
        os.write(fd, steps[step_index]["keys"].encode())
        step_index += 1
_, st = os.waitpid(pid, 0)
try:
    os.killpg(pid, signal.SIGKILL)
except OSError:
    pass
status = os.WEXITSTATUS(st) if os.WIFEXITED(st) else None
name = signal.Signals(os.WTERMSIG(st)).name if os.WIFSIGNALED(st) else None
print(json.dumps({"status": status, "signal": name, "prompts": prompts,
                  "timedOut": timed_out, "transcript": base64.b64encode(bytes(transcript)).decode()}))
`;

/** Run `spec` on a pseudo-terminal and resolve to how it ended. Rejects where no pseudo-terminal is available (Windows). */
export async function drivePty(spec: PtySpec): Promise<PtyResult> {
  if (process.platform === "win32") {
    throw new Error("the pseudo-terminal driver is POSIX only: Windows has no such pty here");
  }
  // Without HOME a child falls back to the account's home from passwd, and setup would write the real configuration.
  if (!spec.env.HOME || spec.env.HOME === os.userInfo().homedir) {
    throw new Error("the pseudo-terminal driver needs an isolated HOME in its environment");
  }
  const child = spawn("python3", ["-I", "-c", PROGRAM, JSON.stringify(spec)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (text: string) => (out += text));
  child.stderr.on("data", (text: string) => (err += text));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("error", (error) =>
      reject(new Error(`python3 is needed for the pty tests: ${error.message}`)),
    );
    child.on("close", resolve);
  });
  if (code !== 0) throw new Error(`the pty driver failed (${code}): ${err}`);
  const parsed = JSON.parse(out.trim().split("\n").pop() ?? "{}") as {
    status: number | null;
    signal: string | null;
    prompts: number;
    timedOut: boolean;
    transcript: string;
  };
  return {
    status: parsed.status,
    signal: parsed.signal,
    prompts: parsed.prompts,
    timedOut: parsed.timedOut,
    transcript: Buffer.from(parsed.transcript, "base64"),
  };
}
