// Clock diagnostics from the helper's chunk log keys (hostStartNs, devFrames, droppedBefore, droppedAfter)
// and the stored helper health events. Numbers only: no limit, no pass or fail. See docs/plans/gate8-clock-diagnostics-20261129.md.

/** Chunk log lines that carry clock evidence; older chunks and the Windows helper have none. */
export function parseClockChunks(logText) {
  const chunks = [];
  let total = 0;
  for (const line of logText.split('\n')) {
    if (!line.trim()) continue;
    let chunk;
    try {
      chunk = JSON.parse(line);
    } catch {
      continue;
    }
    total += 1;
    if (
      ![
        chunk.hostStartNs,
        chunk.devFrames,
        chunk.droppedBefore,
        chunk.droppedAfter,
        chunk.rate,
      ].every(Number.isFinite)
    )
      continue;
    if (chunk.devFrames <= 0 || chunk.hostStartNs <= 0) continue;
    chunks.push(chunk);
  }
  return { chunks, total };
}

/**
 * Over each pair of consecutive rollover chunks, the host time between their first slots should equal the
 * frames delivered at the device rate. The sum of the differences over the run is the implied clock difference.
 * Dropped frames across a pair are counted so they can be told apart from a pure clock difference.
 */
export function clockStats(logText) {
  const { chunks, total } = parseClockChunks(logText);
  const stats = {
    chunksTotal: total,
    chunksWithEvidence: chunks.length,
    pairs: 0,
    droppedFrames: chunks.length ? Math.max(...chunks.map((c) => c.droppedAfter)) : 0,
    deliveredFrames: 0,
    expectedFrames: 0,
    differenceFrames: 0,
    droppedInPairs: 0,
    differenceMs: 0,
    ppm: null,
    maxStepMs: 0,
    // Device sample clock (helper with sampleStart keys): skips are frames the device clock jumped over.
    sampleChunks: 0,
    sampleSkips: 0,
    skippedFrames: 0,
    markedSkips: 0,
    markedFrames: 0,
    hostOnlyChunks: 0,
    hostStepMaxMs: 0,
  };
  for (const c of chunks) {
    if (Number.isFinite(c.sampleStart) && Number.isFinite(c.sampleEnd)) stats.sampleChunks += 1;
    stats.sampleSkips += Number(c.sampleSkips) || 0;
    stats.skippedFrames += Number(c.skippedFrames) || 0;
    if (c.missingCause) {
      stats.markedSkips += 1;
      stats.markedFrames += Number(c.missingFrames) || 0;
    }
    const stepMs = (Number(c.hostStepMaxNs) || 0) / 1e6;
    stats.hostStepMaxMs = Math.max(stats.hostStepMaxMs, stepMs);
    // A host step of 2 ms or more inside a chunk whose device clock never skipped: stamps moved, samples did not.
    if (stepMs >= 2 && !(Number(c.sampleSkips) > 0) && Number.isFinite(c.sampleStart)) stats.hostOnlyChunks += 1;
  }
  let hostNs = 0;
  let nominalNs = 0;
  for (let k = 1; k < chunks.length; k += 1) {
    const prev = chunks[k - 1];
    const next = chunks[k];
    if (next.openReason !== 'rollover' || next.seq !== prev.seq + 1 || next.rate !== prev.rate)
      continue;
    const spanNs = next.hostStartNs - prev.hostStartNs;
    const nominal = (prev.devFrames * 1e9) / prev.rate;
    hostNs += spanNs;
    nominalNs += nominal;
    stats.pairs += 1;
    stats.deliveredFrames += prev.devFrames;
    stats.expectedFrames += (spanNs * prev.rate) / 1e9;
    stats.droppedInPairs += next.droppedBefore - prev.droppedBefore;
    stats.maxStepMs = Math.max(stats.maxStepMs, Math.abs(spanNs - nominal) / 1e6);
  }
  if (stats.pairs > 0 && hostNs > 0) {
    stats.differenceFrames = stats.deliveredFrames - stats.expectedFrames;
    stats.differenceMs = (nominalNs - hostNs) / 1e6;
    stats.ppm = ((nominalNs - hostNs) / hostNs) * 1e6;
  }
  return stats;
}

/** Totals from helper-health.jsonl. ringsWired is null when no event says (older or Windows helper). */
export function healthStats(jsonlText) {
  const stats = { events: 0, droppedFrames: 0, droppedEvents: 0, ringsWired: null };
  for (const line of jsonlText.split('\n')) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.event === 'framesDropped') {
      stats.droppedEvents += 1;
      stats.droppedFrames += Number(event.frames) || 0;
    } else {
      stats.events += 1;
      if (typeof event.ringsWired === 'boolean')
        stats.ringsWired = event.ringsWired && stats.ringsWired !== false;
    }
  }
  return stats;
}

const fixed = (value, digits) => (Number.isFinite(value) ? value.toFixed(digits) : 'n/a');

export function clockLines(track, stats) {
  if (stats.chunksWithEvidence === 0)
    return [`clock ${track}: no clock evidence in ${stats.chunksTotal} chunks (older helper)`];
  return [
    `clock ${track}: ${stats.chunksWithEvidence}/${stats.chunksTotal} chunks with evidence, ${stats.pairs} rollover pairs, ` +
      `dropped frames ${stats.droppedFrames} (${stats.droppedInPairs} inside pairs), ` +
      `delivered ${stats.deliveredFrames} vs expected from host clock ${fixed(stats.expectedFrames, 1)} ` +
      `(difference ${fixed(stats.differenceFrames, 1)} frames, ${fixed(stats.differenceMs, 3)} ms), ` +
      `implied ${fixed(stats.ppm, 3)} ppm, largest step ${fixed(stats.maxStepMs, 3)} ms`,
    stats.sampleChunks === 0
      ? `clock ${track}: no device sample clock in these chunks`
      : `clock ${track}: sample clock on ${stats.sampleChunks} chunks, ${stats.markedSkips} chunks marked as device skips ` +
        `(${stats.markedFrames} frames), ${stats.sampleSkips} skips inside chunks (${stats.skippedFrames} frames), ` +
        `${stats.hostOnlyChunks} chunks with a host-only step of 2 ms or more, largest host step inside a chunk ${fixed(stats.hostStepMaxMs, 3)} ms`,
  ];
}

export function healthLines(stats) {
  return [
    `clock helper health: ${stats.events} health events stored, ${stats.droppedEvents} framesDropped events, ${stats.droppedFrames} frames dropped, ` +
      `capture buffers locked in memory: ${stats.ringsWired === null ? 'not reported' : stats.ringsWired ? 'yes' : 'NO'}`,
  ];
}
