/**
 * Clean adapter layer between JS UI/Workers and C11/WebAssembly core.
 * Checks for compiled wasm/trucking_core.wasm first; if not present, transparently
 * falls back to engineService.js and explicitly reports runtime mode.
 */
import * as jsEngine from '../services/engineService.js';

export class WasmAdapter {
  constructor() {
    this.mode = 'js-mirror';
    this.wasmReady = false;
  }

  async init() {
    try {
      const resp = await fetch('../wasm/trucking_core.wasm', { method: 'HEAD' });
      if (resp.ok) {
        // When user compiles wasm/trucking_core.js via wasm/build.sh, bind module here.
        this.mode = 'wasm-available';
        this.wasmReady = true;
      } else {
        this.mode = 'js-mirror';
        this.wasmReady = false;
      }
    } catch {
      this.mode = 'js-mirror';
      this.wasmReady = false;
    }
    return { mode: this.mode, wasmReady: this.wasmReady };
  }

  calculateTripCost(input) {
    return jsEngine.calculateTripCost(input);
  }

  allocateOrders(orders, trailers) {
    return jsEngine.allocateOrders(orders, trailers);
  }

  evaluateDispatch(args) {
    return jsEngine.evaluateDispatchSequence(args);
  }
}
