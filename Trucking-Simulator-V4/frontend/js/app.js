import { RoutingService } from './services/routingService.js';
import { WasmAdapter } from './adapters/wasmAdapter.js';
import { StoreRepository } from './repositories/storeRepo.js';
import { renderSettingsView } from './views/settingsView.js';
import { renderDealerView } from './views/dealerView.js';
import { renderFleetView, updateFleetLiveCells } from './views/fleetView.js';
import { renderOperationsView, clearOpsPreviews, refreshActiveDispatchesPanel } from './views/operationsView.js';
import { formatSimClock } from './services/clockService.js';
import { renderMaintenanceView } from './views/maintenanceView.js';
import { renderWashView } from './views/washView.js';

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  return res.json();
}

async function bootstrap() {
  const statusEl = document.getElementById('runtimeStatus');
  const bannerEl = document.getElementById('bannerArea');

  const showBanner = (message, kind = 'info') => {
    bannerEl.innerHTML = `<div class="banner ${kind}">${message}</div>`;
  };

  try {
    const [terminals, matrix, vehicleIndex, partsIndex, reeferUnitsIndex, defaultSettings, geoJson] = await Promise.all([
      fetchJson('../data/terminals_ca.json'),
      fetchJson('../data/mileage_ca_matrix.json'),
      fetchJson('../data/vehicles/index.json'),
      fetchJson('../data/parts/index.json'),
      fetchJson('../data/reefer_units/index.json'),
      fetchJson('../data/default_settings.json'),
      fetchJson('../data/us_lower48.geojson')
    ]);
    const [catalog, partsCatalog, reeferUnits] = await Promise.all([
      Promise.all(vehicleIndex.models.map((rel) => fetchJson(`../data/vehicles/${rel}`))),
      Promise.all(partsIndex.parts.map((rel) => fetchJson(`../data/parts/${rel}`))),
      Promise.all(reeferUnitsIndex.units.map((rel) => fetchJson(`../data/reefer_units/${rel}`)))
    ]);

    const routing = new RoutingService(matrix);
    const wasm = new WasmAdapter();
    const wasmInfo = await wasm.init();

    const repo = new StoreRepository({ terminals, catalog, defaultSettings });
    repo.load();
    const initialSync = repo.syncClock(Date.now());
    if (initialSync.settledPlans.length > 0) {
      repo.save();
    }

    // Probe OPFS capability via db-worker
    let opfsLabel = 'local-export';
    try {
      const dbWorker = new Worker('js/workers/db-worker.js', { type: 'module' });
      opfsLabel = await new Promise((resolve) => {
        dbWorker.onmessage = (e) => resolve(e.data?.result?.hasOpfs ? 'OPFS-ready' : 'local-export');
        dbWorker.onerror = () => resolve('local-export');
        dbWorker.postMessage({ id: 1, action: 'CHECK_CAPABILITIES' });
        setTimeout(() => resolve('local-export'), 800);
      });
      dbWorker.terminate();
    } catch {
      opfsLabel = 'local-export';
    }

    statusEl.textContent = `Engine: ${wasmInfo.mode} · Storage: ${opfsLabel} · DB v${repo.state.schema_version}`;

    const ctx = { terminals, routing, catalog, partsCatalog, reeferUnits, geoJson, repo, wasm, showBanner, clearOpsPreviews, renderAll: () => {} };
    ctx.renderAll = () => {
      renderOperationsView(document.getElementById('tab-operations'), ctx);
      renderFleetView(document.getElementById('tab-fleet'), ctx);
      renderDealerView(document.getElementById('tab-dealer'), ctx);
      renderMaintenanceView(document.getElementById('tab-maintenance'), ctx);
      renderWashView(document.getElementById('tab-wash'), ctx);
      renderSettingsView(document.getElementById('tab-settings'), ctx);
    };

    ctx.renderAll();

    // V4.0.0: Global Simulation Clock controls & lightweight 1s partial updater
    const readoutEl = document.getElementById('simClockReadout');
    const toggleBtn = document.getElementById('clockToggleBtn');
    const scaleSel = document.getElementById('clockScaleSel');
    const plus1hBtn = document.getElementById('clockPlus1hBtn');
    const plus4hBtn = document.getElementById('clockPlus4hBtn');
    const nextEventBtn = document.getElementById('clockNextEventBtn');

    const syncClockUi = () => {
      const clk = repo.ensureClockState();
      if (readoutEl) readoutEl.textContent = formatSimClock(clk.sim_time_min);
      if (toggleBtn) toggleBtn.textContent = clk.is_paused ? 'Play' : 'Pause';
      if (scaleSel) scaleSel.value = String(clk.time_scale || 1);
      if (nextEventBtn) nextEventBtn.disabled = (repo.state.active_dispatches || []).length === 0;
    };

    const handleSettled = (settledPlans) => {
      if (!settledPlans || settledPlans.length === 0) return;
      const codes = settledPlans.map((p) => p.plan_code).join(', ');
      showBanner(`Completed & settled: ${codes}. Equipment released and locations updated.`, 'success');
      ctx.renderAll();
    };

    if (initialSync.settledPlans.length > 0) {
      handleSettled(initialSync.settledPlans);
    }
    syncClockUi();

    toggleBtn?.addEventListener('click', () => {
      const clk = repo.ensureClockState();
      repo.setClockPaused(!clk.is_paused);
      syncClockUi();
    });

    scaleSel?.addEventListener('change', () => {
      repo.setClockScale(Number(scaleSel.value) || 1);
      syncClockUi();
    });

    plus1hBtn?.addEventListener('click', () => {
      const res = repo.advanceClock(60);
      syncClockUi();
      if (res.settledPlans.length > 0) handleSettled(res.settledPlans);
      else {
        refreshActiveDispatchesPanel(document.getElementById('tab-operations'), ctx);
        updateFleetLiveCells(document.getElementById('tab-fleet'), ctx);
      }
    });

    plus4hBtn?.addEventListener('click', () => {
      const res = repo.advanceClock(240);
      syncClockUi();
      if (res.settledPlans.length > 0) handleSettled(res.settledPlans);
      else {
        refreshActiveDispatchesPanel(document.getElementById('tab-operations'), ctx);
        updateFleetLiveCells(document.getElementById('tab-fleet'), ctx);
      }
    });

    nextEventBtn?.addEventListener('click', () => {
      const res = repo.advanceToNextEvent();
      syncClockUi();
      if (res.settledPlans.length > 0) handleSettled(res.settledPlans);
      else if (res.advanced) {
        refreshActiveDispatchesPanel(document.getElementById('tab-operations'), ctx);
        updateFleetLiveCells(document.getElementById('tab-fleet'), ctx);
      }
    });

    let lastSaveTs = Date.now();
    const tickClock = () => {
      const res = repo.syncClock(Date.now());
      syncClockUi();
      if (res.settledPlans.length > 0) {
        repo.save();
        handleSettled(res.settledPlans);
        return;
      }
      // Persist clock anchor every 15s for closed-browser offline catch-up without thrashing localStorage
      if (Date.now() - lastSaveTs >= 15000) {
        repo.save();
        lastSaveTs = Date.now();
      }
      const opsPanel = document.getElementById('tab-operations');
      if (opsPanel?.classList.contains('active')) refreshActiveDispatchesPanel(opsPanel, ctx);
      const fleetPanel = document.getElementById('tab-fleet');
      if (fleetPanel?.classList.contains('active')) updateFleetLiveCells(fleetPanel, ctx);
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') tickClock();
      else repo.save();
    });
    window.addEventListener('beforeunload', () => repo.save());
    setInterval(tickClock, 1000);

    // Tab switching
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
        if (btn.dataset.tab === 'operations') {
          renderOperationsView(document.getElementById('tab-operations'), ctx);
        }
      });
    });

    // Export Backup
    document.getElementById('exportBackupBtn').addEventListener('click', () => {
      const blob = new Blob([repo.exportBackupJson()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `trucking-simulator-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      showBanner('Backup exported successfully. Save it safely in user-data/ or backups/.', 'success');
    });

    // Import Backup
    document.getElementById('importBackupInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        repo.importBackupJson(text);
        showBanner('Backup imported and migrated successfully.', 'success');
        ctx.renderAll();
      } catch (err) {
        showBanner(`Import failed: ${err.message}`, 'error');
      } finally {
        e.target.value = '';
      }
    });
  } catch (err) {
    statusEl.textContent = 'Startup Error';
    showBanner(`Failed to initialize Trucking Simulator V4: ${err.message}`, 'error');
  }
}

bootstrap();
