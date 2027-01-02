// prompt.ts — the one prompter of the setup graph (spec 0256 requirements 11 and 13-15).
//
// A question is answered, in order, by a pre-answer (`--answer id=value`, echoed, never asked; its
// header is printed first only for a question with `shownWhenAnswered`), or by a line of the shared
// queue: the option's number or its name, case-insensitive. The terminal state changes only a blank
// line (first option on a terminal, an error otherwise), the retries (three on a terminal, none
// otherwise) and the end of input (the cancel class on a terminal, the fail-closed error otherwise).
// Nothing here calls `process.exit` or reads the process streams.

import type { Io } from "../extension/types.ts";
import { NoAnswerError, SetupCancelled, SetupExit } from "./exit.ts";
import type { LineQueue } from "./prompt-queue.ts";

/** What a cancelled question does (requirement 15): continue as a decline, take the first option, or exit 130. */
export type CancelClass = "decline" | "default" | "abort";

/** The pre-answers of the run; `take` returns the value given for `id`, if any. */
export interface Answers {
  take(id: string): string | undefined;
}

export interface Question {
  readonly id: string;
  readonly header: string;
  readonly options: readonly string[];
  readonly cancel: CancelClass;
  /** A typed line for which this returns true is returned verbatim, before option matching, and is never an invalid answer (the catalogue `?N` preview). */
  readonly passthrough?: (line: string) => boolean;
  /** Print the header before the echo of a pre-answer too, so that a log shows what was accepted (spec 0324 R16). */
  readonly shownWhenAnswered?: true;
  /**
   * The end of the input, on a terminal or not, is "no answer" (`undefined`) instead of the error or the cancel class
   * (spec 0335 R5): the caller decides what that means for its question.
   */
  readonly endReturns?: true;
  /** Settles a waiting question when aborted: the question then returns `undefined` and the caller checks the signal (spec 0335 R5). */
  readonly signal?: AbortSignal;
}

/**
 * A checklist question (spec 0335 R2, R3): the answer is a set of the names in `items`, given by their numbers or their names, separated by
 * commas, or `none`. A blank line keeps `keep`, the list as shown. The numbers refer to `items` in the order the list shows them.
 */
export interface SetQuestion {
  readonly id: string;
  /** The line printed before the answer is read. */
  readonly header: string;
  readonly items: readonly string[];
  readonly keep: readonly string[];
  readonly signal?: AbortSignal;
}

/** What a checklist question gives: the names kept ticked, the input that ended before an answer, or a Ctrl-C. */
export type SetOutcome =
  | { readonly kind: "set"; readonly names: readonly string[] }
  | { readonly kind: "ended" }
  | { readonly kind: "interrupted" };

export interface PromptSession {
  /** The chosen option (or the pre-answer value); `undefined` for a cancelled `decline` question, or for a question that `endReturns` or `signal` settles. */
  choose(question: Question): Promise<string | undefined>;
  /** A checklist question (spec 0335 R2): see `SetQuestion`. */
  chooseSet(question: SetQuestion): Promise<SetOutcome>;
  /** A two-way question; `options` lists the first (default) option first. */
  confirm(
    id: string,
    header: string,
    options?: readonly string[],
    cancel?: CancelClass,
  ): Promise<string | undefined>;
  close(): void;
}

export interface SessionDeps {
  readonly queue: LineQueue;
  readonly answers: Answers;
  readonly io: Io;
  readonly isTty: boolean;
}

/** Invalid answers a terminal accepts before the run stops (the third one is the last). */
export const MAX_ATTEMPTS = 3;

export const answerEcho = (id: string, value: string): string => `[answer] ${id}=${value}`;
export const invalidAnswerMessage = (id: string, options: readonly string[]): string =>
  `Error: invalid answer for '${id}': expected one of: ${options.join(", ")}`;
export const noAnswerMessage = (id: string): string =>
  `Error: no answer for '${id}' (standard input is not a terminal); pass --answer ${id}=<value>`;
/** Names the question by the first line of its header: the lines after it only explain it. */
export const cancelledMessage = (header: string): string =>
  `Setup cancelled at: ${header.split("\n")[0]}`;

/** The option an answer line names (its 1-based number or its name, any case), or `undefined`. */
function resolve(line: string, options: readonly string[]): string | undefined {
  const text = line.trim();
  if (/^[0-9]+$/.test(text)) return options[Number(text) - 1];
  const lower = text.toLowerCase();
  return options.find((option) => option.toLowerCase() === lower);
}

/** The value of a line read while its signal was aborted: the wait is over and no line was taken. */
const ABORTED = Symbol("aborted");

/** The next line, or `ABORTED` when `signal` fires first (the line read afterwards is then not taken by anyone). */
function nextLine(
  queue: LineQueue,
  signal: AbortSignal | undefined,
): Promise<string | undefined | typeof ABORTED> {
  if (signal === undefined) return queue.next();
  if (signal.aborted) return Promise.resolve(ABORTED);
  return new Promise((resolve) => {
    const onAbort = (): void => resolve(ABORTED);
    signal.addEventListener("abort", onAbort, { once: true });
    void queue.next().then((line) => {
      signal.removeEventListener("abort", onAbort);
      resolve(line);
    });
  });
}

/**
 * The names a checklist answer selects, in the order of `items` (spec 0335 R2): `none` selects nothing, and a comma-separated list selects
 * each name (any case) or number (1-based); a name made of digits wins over the position. `undefined` when any part is neither, or `none`
 * stands among names.
 */
export function parseSetAnswer(
  line: string,
  items: readonly string[],
): readonly string[] | undefined {
  const parts = line.split(",").map((part) => part.trim());
  if (parts.length === 1 && parts[0]?.toLowerCase() === "none") return [];
  const chosen = new Set<string>();
  for (const part of parts) {
    if (part === "" || part.toLowerCase() === "none") return undefined;
    const name =
      items.find((item) => item.toLowerCase() === part.toLowerCase()) ??
      (/^[0-9]+$/.test(part) ? items[Number(part) - 1] : undefined);
    if (name === undefined) return undefined;
    chosen.add(name);
  }
  return items.filter((item) => chosen.has(item));
}

/** The error of an invalid checklist answer, naming what is accepted (spec 0256 R15). */
export const invalidSetMessage = (id: string, items: readonly string[]): string =>
  `Error: invalid answer for '${id}': expected numbers or names from ${items.join(", ")}, separated by commas, or none`;

export function createSession(deps: SessionDeps): PromptSession {
  const { queue, answers, io, isTty } = deps;

  const cancelled = (q: Question): string | undefined => {
    if (q.cancel === "abort") {
      io.err(cancelledMessage(q.header));
      throw new SetupCancelled(q.header);
    }
    return q.cancel === "default" ? q.options[0] : undefined;
  };

  const choose = async (q: Question): Promise<string | undefined> => {
    const given = answers.take(q.id);
    if (given !== undefined) {
      if (q.shownWhenAnswered === true) io.out(q.header);
      io.out(answerEcho(q.id, given));
      return given;
    }
    io.out(q.header);
    q.options.forEach((option, i) => io.out(`  ${i + 1}) ${option}`));
    for (let attempt = 1; ; attempt += 1) {
      const line = await nextLine(queue, q.signal);
      if (line === ABORTED) return undefined;
      if (line === undefined) {
        if (q.endReturns === true) return undefined;
        if (!isTty) {
          io.err(noAnswerMessage(q.id));
          throw new NoAnswerError(q.id, noAnswerMessage(q.id));
        }
        return cancelled(q);
      }
      if (q.passthrough?.(line) === true) return line;
      if (isTty && line.trim() === "") return q.options[0];
      const chosen = resolve(line, q.options);
      if (chosen !== undefined) return chosen;
      io.err(invalidAnswerMessage(q.id, q.options));
      if (!isTty || attempt >= MAX_ATTEMPTS) {
        throw new SetupExit(2, invalidAnswerMessage(q.id, q.options));
      }
    }
  };

  const chooseSet = async (q: SetQuestion): Promise<SetOutcome> => {
    const given = answers.take(q.id);
    if (given !== undefined) {
      io.out(answerEcho(q.id, given));
      return { kind: "set", names: parseSetAnswer(given, q.items) ?? [] };
    }
    io.out(q.header);
    for (let attempt = 1; ; attempt += 1) {
      const line = await nextLine(queue, q.signal);
      if (line === ABORTED) return { kind: "interrupted" };
      if (line === undefined) return { kind: "ended" };
      // A blank line keeps the list as shown, on a terminal or not (spec 0335 R2).
      if (line.trim() === "") return { kind: "set", names: q.keep };
      const names = parseSetAnswer(line, q.items);
      if (names !== undefined) return { kind: "set", names };
      io.err(invalidSetMessage(q.id, q.items));
      if (!isTty || attempt >= MAX_ATTEMPTS) {
        throw new SetupExit(2, invalidSetMessage(q.id, q.items));
      }
    }
  };

  return {
    choose,
    chooseSet,
    confirm: (id, header, options = ["no", "yes"], cancel = "decline") =>
      choose({ id, header, options, cancel }),
    close: () => queue.close(),
  };
}
