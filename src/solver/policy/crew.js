// A crew: the same build run in several threads at once, each measuring its share of the candidates.
//
// A route build is one long calculation that cannot be cut into pieces: the account of step i exists only inside
// the chain's own calls. So every member of a crew runs the WHOLE build, the same code on the same input, and all
// of them stand at the same place at every moment. Where the build has several candidates to measure, each member
// takes the next one nobody has taken yet (`claim`), measures it and takes another, until none is left: a member that
// drew a long one holds nobody up. Then they exchange what they found; then
// each goes on with all the results, as if it had measured them all itself. What a build with a crew returns is
// what the build alone returns: the crew changes who works a measurement out, never what is measured or what is
// done with it. The members check that they stand at the same place at every exchange (its `id`): one that has
// gone another way (something in the build that is not the same from run to run) stops the build.
//
// The host is the main thread (member 0); the others are worker threads of the same script. They wait for each
// other asleep (Atomics.wait), since a build never comes back to the event loop to hear a message.
import { Worker, isMainThread, workerData, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

const take = (port, flag, at) => {
  for (;;) {
    const seen = Atomics.load(flag, at), m = receiveMessageOnPort(port);
    if (m) { if (m.message && m.message.dead) throw new Error('crew: a member stopped: ' + m.message.dead); return m.message; }
    Atomics.wait(flag, at, seen, 60000);
  }
};
// The next of a batch nobody has taken: `turn` is [a lock, the batch being shared out, the next of it]. The batches
// come in the same order for every member, and none is at the next batch before all have exchanged this one.
const claim = (turn, batch) => {
  while (Atomics.compareExchange(turn, 0, 0, 1) !== 0) Atomics.wait(turn, 0, 1, 1);
  if (Atomics.load(turn, 1) !== batch) { Atomics.store(turn, 1, batch); Atomics.store(turn, 2, 0); }
  const j = Atomics.add(turn, 2, 1);
  Atomics.store(turn, 0, 0); Atomics.notify(turn, 0);
  return j;
};
const tell = (port, flag, at, message) => { port.postMessage(message); Atomics.add(flag, at, 1); Atomics.notify(flag, at); };

/**
 * The host's side: `others` worker threads of the script at `url` (run with `argv`), each of which is to call
 * memberCrew() and run the same build; `data`: what the host hands each of them to begin with. Returns { n (members in all), k: 0, claim(batch), exchange(id, mine), close() }.
 * claim: the number of the next of batch `batch` (1, 2, ... as the build comes to them) that no member has taken.
 * exchange: `mine` are the host's results of the batch `id`; returns the results of all the members, the host's first.
 */
export function hostCrew(others, url, argv = [], data = null) {
  const flag = new Int32Array(new SharedArrayBuffer(4 * (others + 1))), turn = new Int32Array(new SharedArrayBuffer(12)), ports = [], workers = [];
  for (let k = 1; k <= others; k++) {
    const { port1, port2 } = new MessageChannel();
    ports.push(port1);
    workers.push(new Worker(url, { argv, workerData: { crew: { k, n: others + 1, port: port2, flag, turn, data } }, transferList: [port2], resourceLimits: { maxOldGenerationSizeMb: 6144 } }));
  }
  return {
    n: others + 1, k: 0,
    claim: batch => claim(turn, batch),
    exchange(id, mine) {
      const all = [...mine];
      for (const port of ports) {
        const m = take(port, flag, 0);
        if (m.id !== id) throw new Error('crew: a member is at another place of the build (' + String(m.id).slice(0, 60) + ' against ' + String(id).slice(0, 60) + ')');
        all.push(...m.mine);
      }
      ports.forEach((port, w) => tell(port, flag, w + 1, { id, all }));
      return all;
    },
    close() { for (const w of workers) w.terminate(); },
  };
}

/** A member's side, in a worker thread the host started: { n, k, exchange(id, mine), dead(message) }; null on the main thread. */
export function memberCrew() {
  const c = !isMainThread && workerData && workerData.crew;
  if (!c) return null;
  return {
    n: c.n, k: c.k, data: c.data,
    claim: batch => claim(c.turn, batch),
    exchange(id, mine) {
      tell(c.port, c.flag, 0, { id, mine });
      const m = take(c.port, c.flag, c.k);
      if (m.id !== id) throw new Error('crew: the host is at another place of the build');
      return m.all;
    },
    dead(message) { tell(c.port, c.flag, 0, { dead: String(message).slice(0, 500) }); },
  };
}
