import { useEffect, useRef, useState, type FormEvent } from 'react'
import { DEFAULT_TRACE_CONTROLS, MAX_CONTROL_MESSAGE_RATE, MAX_CONTROL_UPDATES_PER_MESSAGE, type TraceControls } from '../app/traceControls'
import { createTracePreview, type TracePreview } from '../app/tracePreview'
import { ReplaySession, type ReplaySessionSnapshot } from '../app/replaySession'

export function ReplayLab() {
  const [traceControls, setTraceControls] = useState<TraceControls>(DEFAULT_TRACE_CONTROLS)
  const [traceSummary, setTraceSummary] = useState<Omit<TracePreview, 'entries'> | undefined>()
  const [traceError, setTraceError] = useState<string | undefined>()
  const replaySession = useRef<ReplaySession | undefined>(undefined)
  const nextRunId = useRef(0)
  const [liveReplay, setLiveReplay] = useState<ReplaySessionSnapshot | undefined>()
  const [liveRates, setLiveRates] = useState({ postedPerSecond: 0, receivedPerSecond: 0 })
  const lastRateSample = useRef<{ at: number; posted: number; received: number } | undefined>(undefined)

  // Sample worker replay diagnostics for React without rerendering per message.
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const snapshot = replaySession.current?.getSnapshot()
      if (!snapshot) return
      setLiveReplay(snapshot)
      const now = performance.now()
      const previous = lastRateSample.current
      if (previous) {
        const elapsedSeconds = (now - previous.at) / 1_000
        if (elapsedSeconds > 0) setLiveRates({
          postedPerSecond: Math.max(0, (snapshot.postedCount - previous.posted) / elapsedSeconds),
          receivedPerSecond: Math.max(0, (snapshot.receivedCount - previous.received) / elapsedSeconds),
        })
      }
      lastRateSample.current = { at: now, posted: snapshot.postedCount, received: snapshot.receivedCount }
    }, 250)
    return () => {
      window.clearInterval(intervalId)
      replaySession.current?.dispose()
      replaySession.current = undefined
    }
  }, [])

  const generateTrace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    try {
      const preview = createTracePreview(traceControls)
      const runId = nextRunId.current++
      const nextSession = new ReplaySession(preview.entries, runId)
      replaySession.current?.dispose()
      replaySession.current = nextSession
      lastRateSample.current = undefined
      setLiveRates({ postedPerSecond: 0, receivedPerSecond: 0 })
      setLiveReplay(nextSession.getSnapshot())
      setTraceSummary({
        scheduledDurationSeconds: preview.scheduledDurationSeconds,
        diagnostics: preview.diagnostics,
      })
      setTraceError(undefined)
    } catch (error) {
      setTraceError(error instanceof Error ? error.message : 'Could not generate trace')
    }
  }

  const updateTraceControl = (field: keyof TraceControls, value: number) => {
    setTraceControls((current) => ({ ...current, [field]: value }))
    replaySession.current?.dispose()
    replaySession.current = undefined
    lastRateSample.current = undefined
    setLiveReplay(undefined)
    setLiveRates({ postedPerSecond: 0, receivedPerSecond: 0 })
    setTraceSummary(undefined)
    setTraceError(undefined)
  }

  const replayCommand = (command: 'start' | 'pause' | 'reset' | 'stop') => {
    replaySession.current?.[command]()
    setLiveReplay(replaySession.current?.getSnapshot())
    if (command === 'reset') {
      lastRateSample.current = undefined
      setLiveRates({ postedPerSecond: 0, receivedPerSecond: 0 })
    }
  }

  return (
    <section className="replay-card" aria-label="Worker replay lab">
      <form className="trace-form" onSubmit={generateTrace}>
        <div>
          <p className="section-label">Step 1 · Prepare</p>
          <h2>Generate a telemetry trace</h2>
          <p className="replay-explanation">
            Simulate 130 ticks now and record one snapshot plus the changed entities as JSON messages. This prepares the workload; it does not start delivery.
          </p>
        </div>
        <div className="trace-fields">
          <label htmlFor="trace-seed">Scenario seed
            <input id="trace-seed" type="number" min="0" max="4294967295" step="1"
              value={traceControls.seed}
              onChange={(event) => updateTraceControl('seed', Number(event.target.value))} />
          </label>
          <label htmlFor="trace-rate">Target messages / second
            <input id="trace-rate" type="number" min="1" max={MAX_CONTROL_MESSAGE_RATE} step="1"
              value={traceControls.messagesPerSecond}
              onChange={(event) => updateTraceControl('messagesPerSecond', Number(event.target.value))} />
          </label>
          <label htmlFor="trace-batch">Updates / message
            <input id="trace-batch" type="number" min="1" max={MAX_CONTROL_UPDATES_PER_MESSAGE} step="1"
              value={traceControls.updatesPerMessage}
              onChange={(event) => updateTraceControl('updatesPerMessage', Number(event.target.value))} />
          </label>
        </div>
        <button className="primary-button" type="submit">Generate trace</button>
        {traceError && <p className="trace-error" role="alert">{traceError}</p>}
        {traceSummary && <div className="trace-summary" aria-live="polite">
          <span>Prepared workload · {traceSummary.scheduledDurationSeconds.toFixed(2)}s intended delivery</span>
          <dl className="metrics">
            <div><dt>JSON messages</dt><dd>{traceSummary.diagnostics.generatedMessageCount.toLocaleString()}</dd></div>
            <div><dt>Delta messages</dt><dd>{traceSummary.diagnostics.deltaMessageCount.toLocaleString()}</dd></div>
            <div><dt>Entity updates inside deltas</dt><dd>{traceSummary.diagnostics.entityUpdateCount.toLocaleString()}</dd></div>
            <div><dt>Target messages/s</dt><dd>{traceSummary.diagnostics.intendedMessagesPerSecond.toLocaleString()}</dd></div>
            <div><dt>Nominal updates/s</dt><dd>{Math.round(traceSummary.diagnostics.nominalEntityUpdatesPerSecond).toLocaleString()}</dd></div>
          </dl>
        </div>}
      </form>
      <div className="replay-panel" aria-label="Replay delivery">
        <div>
          <p className="section-label">Step 2 · Deliver</p>
          <h2>Replay through the worker</h2>
          <p className="replay-explanation">
            Start posts those JSON messages one by one. The main thread receives and applies them to a separate client world. Its renderer comes in Phase 3; for now, the counters and client tick show the result.
          </p>
        </div>
        {liveReplay ? <>
          <p>Worker status: <strong>{liveReplay.state}</strong></p>
          <div className="replay-actions">
            <button className="primary-button" type="button" onClick={() => replayCommand('start')} disabled={liveReplay.state !== 'ready' && liveReplay.state !== 'paused'}>Start</button>
            <button type="button" onClick={() => replayCommand('pause')} disabled={liveReplay.state !== 'running'}>Pause</button>
            <button type="button" onClick={() => replayCommand('reset')}>Reset replay</button>
            <button type="button" onClick={() => replayCommand('stop')} disabled={!['ready', 'running', 'paused'].includes(liveReplay.state)}>Stop</button>
          </div>
          <dl className="metrics" aria-live="polite">
            <div><dt>Worker posted</dt><dd>{liveReplay.postedCount.toLocaleString()} / {liveReplay.totalCount.toLocaleString()}</dd></div>
            <div><dt>Main thread received</dt><dd>{liveReplay.receivedCount.toLocaleString()}</dd></div>
            <div><dt>Posted/s (sampled)</dt><dd>{Math.round(liveRates.postedPerSecond).toLocaleString()}</dd></div>
            <div><dt>Received/s (sampled)</dt><dd>{Math.round(liveRates.receivedPerSecond).toLocaleString()}</dd></div>
            <div><dt>Late messages</dt><dd>{liveReplay.lateMessageCount.toLocaleString()}</dd></div>
            <div><dt>Latest lateness</dt><dd>{(liveReplay.latestLatenessMicroseconds / 1_000).toFixed(2)} ms</dd></div>
            <div><dt>Client tick reconstructed</dt><dd>{liveReplay.clientTick ?? '—'}</dd></div>
          </dl>
          {liveReplay.needsSnapshot && <p className="trace-error">Replay needs a fresh snapshot.</p>}
          {liveReplay.error && <p className="trace-error" role="alert">{liveReplay.error}</p>}
        </> : <p className="replay-empty">Generate a trace to prepare the worker.</p>}
      </div>
    </section>
  )
}
