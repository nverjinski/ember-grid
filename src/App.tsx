import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import './App.css'
import { DEFAULT_TRACE_CONTROLS, MAX_CONTROL_MESSAGE_RATE, MAX_CONTROL_UPDATES_PER_MESSAGE, type TraceControls } from './app/traceControls'
import { createTracePreview, type TracePreview } from './app/tracePreview'
import { ReplaySession, type ReplaySessionSnapshot } from './app/replaySession'
import { checksumWorld } from './simulation/checksum'
import { FUEL_BED_PROFILES } from './simulation/fuelBeds'
import { createWildfireResponseScenario } from './simulation/scenarios'
import { Simulation } from './simulation/simulation'
import { SIMULATION_TICK_MILLISECONDS } from './simulation/step'
import type { WorldState } from './simulation/types'

const DEMO_INITIALIZATION = {
  width: 32,
  height: 20,
  seed: 42,
  sensorCount: 16,
}

const JUMP_TICK_LIMIT = 2_000
const TERRAIN_GLYPHS = ['g', 't', 's', 'x'] as const
const DEMO_SCENARIO = createWildfireResponseScenario(DEMO_INITIALIZATION)

function createDemoSimulation(): Simulation {
  return new Simulation(DEMO_INITIALIZATION, DEMO_SCENARIO.events)
}

function renderTextGrid(world: WorldState): string {
  const sensorByCell = new Map(
    world.sensors.map((sensor) => [sensor.cellId, sensor.status]),
  )
  const rows: string[] = []

  for (let y = 0; y < world.dimensions.height; y += 1) {
    let row = ''
    for (let x = 0; x < world.dimensions.width; x += 1) {
      const cellId = y * world.dimensions.width + x
      const fire = world.current.fireIntensityIndex[cellId]
      const smoke = world.current.smokeDensityIndex[cellId]
      const sensorStatus = sensorByCell.get(cellId)

      if (fire >= 750) row += '@'
      else if (fire >= 300) row += '*'
      else if (fire > 0) row += '+'
      else if (sensorStatus === 'failed') row += '!'
      else if (sensorStatus === 'active') row += 'i'
      else if (smoke > 0) row += '~'
      else row += TERRAIN_GLYPHS[world.terrain.fuelBedCode[cellId]] ?? '?'
    }
    rows.push(row)
  }

  return rows.join('\n')
}

function summarizeWorld(world: WorldState) {
  let burningCells = 0
  let smokyCells = 0
  let totalTemperatureDeciCelsius = 0
  let totalSurfaceFuelLoad = 0

  for (let cellId = 0; cellId < world.cellCount; cellId += 1) {
    if (world.current.fireIntensityIndex[cellId] > 0) burningCells += 1
    if (world.current.smokeDensityIndex[cellId] > 0) smokyCells += 1
    totalTemperatureDeciCelsius +=
      world.current.temperatureDeciCelsius[cellId]
    totalSurfaceFuelLoad +=
      world.current.surfaceFuelLoadGramsPerSquareMeter[cellId]
  }

  return {
    burningCells,
    smokyCells,
    failedSensors: world.sensors.filter(({ status }) => status === 'failed')
      .length,
    averageTemperatureCelsius:
      totalTemperatureDeciCelsius / world.cellCount / 10,
    averageSurfaceFuelLoad: totalSurfaceFuelLoad / world.cellCount,
  }
}

function App() {
  const [simulation] = useState(createDemoSimulation)
  const [isPlaying, setIsPlaying] = useState(false)
  const [jumpTick, setJumpTick] = useState(50)
  const [traceControls, setTraceControls] = useState<TraceControls>(DEFAULT_TRACE_CONTROLS)
  const [traceSummary, setTraceSummary] = useState<Omit<TracePreview, 'entries'> | undefined>()
  const [traceError, setTraceError] = useState<string | undefined>()
  const replaySession = useRef<ReplaySession | undefined>(undefined)
  const nextRunId = useRef(0)
  const [liveReplay, setLiveReplay] = useState<ReplaySessionSnapshot | undefined>()
  const [liveRates, setLiveRates] = useState({ postedPerSecond: 0, receivedPerSecond: 0 })
  const lastRateSample = useRef<{ at: number; posted: number; received: number } | undefined>(undefined)
  const [world, setWorld] = useState<WorldState>(() => ({
    ...simulation.world,
  }))

  const refresh = useCallback(
    () => setWorld({ ...simulation.world }),
    [simulation],
  )

  // Advance the independent simulation preview while its clock is playing.
  useEffect(() => {
    if (!isPlaying) return undefined

    const intervalId = window.setInterval(() => {
      simulation.step()
      refresh()
    }, SIMULATION_TICK_MILLISECONDS)

    return () => window.clearInterval(intervalId)
  }, [isPlaying, simulation, refresh])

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

  const summary = summarizeWorld(world)
  const checksum = checksumWorld(world)
  const elapsedSeconds =
    (world.tick * SIMULATION_TICK_MILLISECONDS) / 1_000

  const step = () => {
    simulation.step()
    refresh()
  }

  const reset = () => {
    setIsPlaying(false)
    simulation.reset()
    refresh()
  }

  const jump = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setIsPlaying(false)
    const targetTick = Math.min(
      JUMP_TICK_LIMIT,
      Math.max(0, Math.floor(jumpTick)),
    )
    if (targetTick < simulation.world.tick) simulation.reset()
    simulation.advanceToTick(targetTick)
    setJumpTick(targetTick)
    refresh()
  }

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

  const replayLab = (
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

  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">Phase 2 · telemetry replay</p>
          <h1>EmberGrid</h1>
          <p className="lede">
            Build a repeatable message workload, then watch a worker deliver it to a separate client world.
          </p>
        </div>
      </header>

      {replayLab}

      <details className="simulation-details">
        <summary>Underlying simulation preview · independent controls</summary>
        <p>This earlier text-grid demo reads the authoritative simulation directly. Its Play, Step, and Jump controls do not affect the generated trace or worker replay above.</p>
      <section className="workspace" aria-label="Independent simulation preview">
        <div className="world-card">
          <div className="card-heading">
            <div>
              <p className="section-label">Scenario</p>
              <h2>{DEMO_SCENARIO.name}</h2>
              <p>{DEMO_SCENARIO.description}</p>
            </div>
            <div className="tick-readout">
              <span>Tick</span>
              <strong>{world.tick.toLocaleString()}</strong>
              <small>{elapsedSeconds.toFixed(1)} simulated seconds</small>
            </div>
          </div>

          <div className="grid-frame">
            <pre aria-label="Text representation of the EmberGrid world">
              {renderTextGrid(world)}
            </pre>
          </div>

          <div className="legend" aria-label="Grid legend">
            <span><b>@ * +</b> fire</span>
            <span><b>~</b> smoke</span>
            <span><b>i / !</b> active / failed sensor</span>
            {FUEL_BED_PROFILES.map((profile) => (
              <span key={profile.code}>
                <b>{TERRAIN_GLYPHS[profile.code]}</b> {profile.name}
              </span>
            ))}
          </div>
        </div>

        <aside className="control-card">
          <div>
            <p className="section-label">Controls</p>
            <h2>Simulation clock</h2>
          </div>

          <div className="button-row">
            <button
              className="primary-button"
              type="button"
              onClick={() => setIsPlaying((playing) => !playing)}
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button type="button" onClick={step} disabled={isPlaying}>
              Step
            </button>
            <button type="button" onClick={reset}>Reset</button>
          </div>

          <form className="jump-form" onSubmit={jump}>
            <label htmlFor="jump-tick">Jump to tick</label>
            <div>
              <input
                id="jump-tick"
                type="number"
                min="0"
                max={JUMP_TICK_LIMIT}
                step="1"
                value={jumpTick}
                onChange={(event) => setJumpTick(Number(event.target.value))}
              />
              <button type="submit">Jump</button>
            </div>
          </form>

          <dl className="metrics">
            <div><dt>Burning cells</dt><dd>{summary.burningCells}</dd></div>
            <div><dt>Smoke cells</dt><dd>{summary.smokyCells}</dd></div>
            <div><dt>Average temperature</dt><dd>{summary.averageTemperatureCelsius.toFixed(1)}°C</dd></div>
            <div><dt>Average surface fuel</dt><dd>{summary.averageSurfaceFuelLoad.toFixed(0)} g/m²</dd></div>
            <div><dt>Wind</dt><dd>{world.wind.direction}, {(world.wind.speedCentimetersPerSecond / 100).toFixed(1)} m/s</dd></div>
            <div><dt>Failed sensors</dt><dd>{summary.failedSensors} / {world.sensors.length}</dd></div>
          </dl>

          <div className="checksum">
            <span>Authoritative checksum</span>
            <code>{checksum}</code>
          </div>

          <ol className="timeline">
            {DEMO_SCENARIO.milestones.map((milestone) => (
              <li
                key={milestone.tick}
                data-reached={world.tick >= milestone.tick}
              >
                <span>{milestone.tick}</span>
                {milestone.label}
              </li>
            ))}
          </ol>
        </aside>
      </section>
      </details>
    </main>
  )
}

export default App
