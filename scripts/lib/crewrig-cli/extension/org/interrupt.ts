// interrupt.ts — the interrupt of an organization run (spec 0334 R10, R11; review i2-F1). A SIGINT, whether the terminal sends it to the
// process group during a step or a prompt turns a Ctrl-C into it, raises one flag for the whole run. Every step checks the flag before its
// next write, so that the run stops with nothing further written and says so. The process listener lives for the run only: outside it the
// default action of the signal is kept.

/** The refusal of a run that an interrupt stopped while its extensions were fetched and built: nothing has been written yet. */
export const INTERRUPTED_PREPARING =
  "the run was interrupted while its extensions were prepared; nothing was installed";

/** The refusal of a run that an interrupt stopped before an assistant's copies: what was placed before is listed above it. */
export const interruptedBefore = (cli: string): string =>
  `the run was interrupted before ${cli}; only the copies listed above were installed`;

/** The interrupt of one run: whether it was raised, the calls it makes when raised, and the listener that raises it. */
export interface Interrupt {
  /** Whether the run has been interrupted. */
  raised(): boolean;
  /** Call `call` when the run is interrupted, at once when it already is; returns the function that removes the call. */
  onRaise(call: () => void): () => void;
  /** Raise the interrupt: the process listener and the prompt of the consent call it. */
  raise(): void;
  /** Remove the process listener; the run is over. */
  stop(): void;
}

/** Start the interrupt of a run, with a listener on SIGINT that the caller removes with `stop` when the run ends. */
export function startInterrupt(): Interrupt {
  let raised = false;
  const calls = new Set<() => void>();
  const onSignal = (): void => interrupt.raise();
  const interrupt: Interrupt = {
    raised: () => raised,
    onRaise(call) {
      if (raised) {
        call();
        return () => undefined;
      }
      calls.add(call);
      return () => {
        calls.delete(call);
      };
    },
    raise() {
      if (raised) return;
      raised = true;
      for (const call of [...calls]) call();
      calls.clear();
    },
    stop() {
      process.off("SIGINT", onSignal);
    },
  };
  process.on("SIGINT", onSignal);
  return interrupt;
}
