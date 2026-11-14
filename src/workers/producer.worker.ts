import {
  connectProducerWorker,
  type ProducerWorkerScope,
} from "./producerWorkerConnection";

// This module is compiled for a worker, but the app-wide TypeScript config
// exposes DOM globals. At runtime, globalThis is the worker's global scope.
connectProducerWorker(globalThis as unknown as ProducerWorkerScope);
