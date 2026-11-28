import './App.css'
import { ReplayLab } from './components/ReplayLab'
import { SimulationPreview } from './components/SimulationPreview'

function App() {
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

      <ReplayLab />
      <SimulationPreview />
    </main>
  )
}

export default App
