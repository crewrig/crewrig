// ack-sequenced-child.ts: a Node.js child script (for `node -e`) whose writes are ordered by the
// parent's acknowledgements, never by timers. Two pipes (stdout, stderr) have no cross-pipe order of
// their own: whichever is readable first in an event-loop turn is delivered first, whatever the child
// wrote first. Here the child writes a piece only once the parent created the ack file of the previous
// one, so arrival order is write order under any host load. The 30 s deadline is a hang guard that
// exits 9, not a property under test.

/**
 * `argv[1]` and `argv[2]` are the ack files of the first and second pieces. The child writes
 * `one\n` to stdout, `two\n` to stderr once `argv[1]` exists, then `three\n` to stdout once `argv[2]`
 * exists, and exits 3.
 */
export const ACK_SEQUENCED_CHILD =
  "const fs=require('node:fs');" +
  "const waitFor=(file,then)=>{const stop=Date.now()+30000;" +
  "const tick=()=>{if(fs.existsSync(file))return then();" +
  "if(Date.now()>stop)process.exit(9);setTimeout(tick,5)};tick()};" +
  "process.stdout.write('one\\n');" +
  "waitFor(process.argv[1],()=>{process.stderr.write('two\\n');" +
  "waitFor(process.argv[2],()=>{process.stdout.write('three\\n');process.exitCode=3})})";
