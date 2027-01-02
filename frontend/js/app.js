import { ensureDriverBoard, setDriverNameLexicon } from './services/driverService.js';
import { RoutingService } from './services/routingService.js';
import { RoadGraphService } from './services/roadGraphService.js';
import { WasmAdapter } from './adapters/wasmAdapter.js';
import { StoreRepository } from './repositories/storeRepo.js';
import { renderSettingsView } from './views/settingsView.js';
import { renderDealerView } from './views/dealerView.js';
import { renderDriversView } from './views/driversView.js';
import { renderFleetView, updateFleetLiveCells } from './views/fleetView.js';
import { renderOperationsView, clearOpsPreviews, refreshActiveDispatchesPanel, refreshLoadBoardPanel, refreshTrafficMapLayers } from './views/operationsView.js';
import { applyTrafficSnapshot, advanceTrafficTo, exportTrafficSnapshot } from './services/trafficService.js';
import { advanceTerminalQueuesTo, exportTerminalQueueSnapshot } from './services/terminalGateService.js';
import { advanceRoadworkTo, applyRoadworkToGraph, exportRoadworkSnapshot, getUpstreamSpillbackSet } from './services/roadworkService.js';
import { formatSimClock, computeNextMonthDeltaMinutes } from './services/clockService.js';
import { renderMaintenanceView, refreshMaintenanceLivePanel } from './views/maintenanceView.js';
import { renderWashView, refreshWashLivePanel } from './views/washView.js';
import { renderCalendarView } from './views/calendarView.js';
import { renderWeatherView, refreshWeatherMapSize } from './views/weatherView.js';
import { applyWeatherToGraph, WEATHER_TICK_MINUTES } from './services/weatherService.js';
import { advanceIncidentsTo, applyIncidentsToGraph, exportIncidentsSnapshot, getIncidentSpillbackSet, evaluateDispatchClosures } from './services/incidentService.js';
import { calendarFromAbsDay } from './services/clockService.js';
import { getSeasonForMonth } from './services/seasonService.js';
import { getActiveHolidayContext } from './services/holidayService.js';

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
    const [terminals, matrix, vehicleIndex, partsIndex, reeferUnitsIndex, defaultSettings, geoJson, commoditiesData, driverNamesData, roadIndex] = await Promise.all([
      fetchJson('../data/terminals_ca.json'),
      fetchJson('../data/mileage_ca_matrix.json'),
      fetchJson('../data/vehicles/index.json'),
      fetchJson('../data/parts/index.json'),
      fetchJson('../data/reefer_units/index.json'),
      fetchJson('../data/default_settings.json'),
      fetchJson('../data/us_lower48.geojson'),
      fetchJson('../data/commodities.json'),
      fetchJson('../data/driver_names.json'),
      fetchJson('../data/roads/index.json')
    ]);
    const commodities = commoditiesData?.commodities || [];
    setDriverNameLexicon(driverNamesData);
    const [catalog, partsCatalog, reeferUnits, roadStates, restAreaFiles, roadRender] = await Promise.all([
      Promise.all(vehicleIndex.models.map((rel) => fetchJson(`../data/vehicles/${rel}`))),
      Promise.all(partsIndex.parts.map((rel) => fetchJson(`../data/parts/${rel}`))),
      Promise.all(reeferUnitsIndex.units.map((rel) => fetchJson(`../data/reefer_units/${rel}`))),
      Promise.all((roadIndex.states || []).map((st) => fetchJson(`../data/roads/states/${st}.json`))),
      Promise.all((roadIndex.rest_areas_files || []).map((rf) => fetchJson(`../data/roads/${rf}`))),
      fetchJson('../data/roads/states/ca_render.json').catch(() => null)
    ]);

    const routing = new RoutingService(matrix);
    const roadGraph = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);
    const wasm = new WasmAdapter();
    const wasmInfo = await wasm.init();

    const repo = new StoreRepository({ terminals, catalog, defaultSettings });
    repo.load();
    const initialSync = repo.syncClock(Date.now());
    if (initialSync.settledPlans.length > 0 || (initialSync.settledWashes || []).length > 0 || (initialSync.settledMaintenances || []).length > 0) {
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

    // V5.1.0 / V5.3.0: Restore & advance 15-min live roadwork + traffic state machines
    const syncTrafficNow = (persist = true) => {
      const nowSim = Number(repo.ensureClockState().sim_time_min || 0);
      const weatherTick = Math.floor(nowSim / WEATHER_TICK_MINUTES);
      const weatherChanged = typeof ctx !== 'undefined' && weatherTick !== ctx._lastWeatherHour;
      if (typeof ctx !== 'undefined') ctx._lastWeatherHour = weatherTick;
      applyWeatherToGraph(roadGraph, nowSim);
      const rwRes = advanceRoadworkTo(roadGraph, repo.state.roadwork, nowSim, repo.state.active_dispatches || []);
      if (rwRes.changed) {
        repo.state.roadwork = exportRoadworkSnapshot(rwRes.events, rwRes.tickMin);
      }
      const incRes = advanceIncidentsTo(roadGraph, repo.state.incidents, nowSim, Math.random);
      const spillbackIds = getUpstreamSpillbackSet(roadGraph, rwRes.events);
      for (const eid of getIncidentSpillbackSet(roadGraph, incRes.events)) {
        spillbackIds.add(eid);
      }
      const saved = repo.state.traffic;
      const res = advanceTrafficTo(roadGraph, saved?.last_tick_min ?? null, nowSim, Math.random, spillbackIds);
      if (res.changed) {
        repo.state.traffic = exportTrafficSnapshot(roadGraph, res.tickMin);
      }
      const qRes = advanceTerminalQueuesTo(repo.state.terminal_queues, nowSim, Math.random);
      if (qRes.changed) {
        repo.state.terminal_queues = exportTerminalQueueSnapshot(qRes.snapshot);
      }
      const closureEval = evaluateDispatchClosures(
        roadGraph,
        repo.state.active_dispatches || [],
        nowSim,
        incRes.alertedKeys,
        repo.state.equipment_units || []
      );
      if (typeof ctx !== 'undefined') ctx.dispatchClosureStatus = closureEval.statusByTractor;
      const alertChanged = closureEval.updatedAlertKeys.length !== (repo.state.incidents?.alerted_keys?.length || 0);
      if (incRes.changed || alertChanged) {
        repo.state.incidents = exportIncidentsSnapshot(incRes.events, incRes.tickMin, closureEval.updatedAlertKeys);
      }
      for (const al of closureEval.newAlerts) {
        const msg = al.status === 'trapped'
          ? `${al.tractorLabel} trapped on ${al.highway} (${al.direction}) due to ${al.reason}. Waiting for reopening.`
          : al.status === 'detouring'
            ? `${al.tractorLabel} detouring around ${al.highway} (${al.direction}) ${al.reason}.`
            : `${al.tractorLabel} holding ahead of ${al.highway} (${al.direction}) ${al.reason}.`;
        showBanner(msg, al.status === 'trapped' ? 'error' : 'info');
      }
      const anyChanged = Boolean(res.changed || qRes.changed || rwRes.changed || incRes.changed || alertChanged || weatherChanged);
      if ((rwRes.changed || incRes.changed || alertChanged || res.changed || qRes.changed) && persist) repo.save();
      return { ...res, changed: anyChanged };
    };
    if (repo.state.roadwork && Array.isArray(repo.state.roadwork.events)) {
      applyRoadworkToGraph(roadGraph, repo.state.roadwork.events);
    }
    if (repo.state.incidents && Array.isArray(repo.state.incidents.events)) {
      applyIncidentsToGraph(roadGraph, repo.state.incidents.events);
    }
    if (repo.state.traffic && repo.state.traffic.last_tick_min != null) {
      applyTrafficSnapshot(roadGraph, repo.state.traffic);
    }

    const ctx = { terminals, routing, roadGraph, roadRender, catalog, partsCatalog, reeferUnits, commodities, geoJson, repo, wasm, showBanner, clearOpsPreviews, dispatchClosureStatus: new Map(), renderAll: () => {} };
    syncTrafficNow(true);
    repo.syncLoadBoardNow({ commodities, routing, terminals });
    const dirtyTabs = new Set(['operations', 'fleet', 'dealer', 'drivers', 'maintenance', 'wash', 'weather', 'calendar', 'settings']);
    const renderTab = (tabName) => {
      dirtyTabs.delete(tabName);
      if (tabName === 'operations') renderOperationsView(document.getElementById('tab-operations'), ctx);
      else if (tabName === 'fleet') renderFleetView(document.getElementById('tab-fleet'), ctx);
      else if (tabName === 'dealer') renderDealerView(document.getElementById('tab-dealer'), ctx);
      else if (tabName === 'drivers') renderDriversView(document.getElementById('tab-drivers'), ctx);
      else if (tabName === 'maintenance') renderMaintenanceView(document.getElementById('tab-maintenance'), ctx);
      else if (tabName === 'wash') renderWashView(document.getElementById('tab-wash'), ctx);
      else if (tabName === 'weather') {
        if (ctx.roadGraph) applyWeatherToGraph(ctx.roadGraph, ctx.repo.state.sim_clock?.sim_time_min ?? ctx.repo.state.sim_time_min ?? 0);
        renderWeatherView(document.getElementById('tab-weather'), { state: ctx.repo.state });
      } else if (tabName === 'calendar') {
        renderCalendarView(document.getElementById('tab-calendar'), {
          state: ctx.repo.state,
          commodities: ctx.commodities,
          _calendarCursor: ctx._calendarCursor,
          _calendarSelectedDay: ctx._calendarSelectedDay,
        });
      } else if (tabName === 'settings') renderSettingsView(document.getElementById('tab-settings'), ctx);
    };

    ctx.renderAll = () => {
      for (const t of ['operations', 'fleet', 'dealer', 'maintenance', 'wash', 'weather', 'calendar', 'settings']) {
        dirtyTabs.add(t);
      }
      const activeTab = document.querySelector('.tab-btn.active')?.dataset.tab || 'operations';
      renderTab(activeTab);
    };

    ctx.renderAll();

    // V4.0.0: Global Simulation Clock controls & lightweight 1s partial updater
    const readoutEl = document.getElementById('simClockReadout');
    const seasonBadgeEl = document.getElementById('simSeasonBadge');
    const ntdawBannerEl = document.getElementById('ntdawBanner');
    let lastBadgeAbsDay = -1;
    const initSimMin = Number(ctx.repo.state.sim_clock?.sim_time_min ?? ctx.repo.state.sim_time_min ?? 0);
    if (ctx.roadGraph && Math.floor(initSimMin / WEATHER_TICK_MINUTES) !== ctx._lastWeatherHour) {
      ctx._lastWeatherHour = Math.floor(initSimMin / WEATHER_TICK_MINUTES);
      applyWeatherToGraph(ctx.roadGraph, initSimMin);
    }
    const dotEl = document.getElementById('simClockDot');
    const toggleBtn = document.getElementById('clockToggleBtn');
    const scaleSel = document.getElementById('clockScaleSel');
    const skipMenuBtn = document.getElementById('clockSkipMenuBtn');
    const skipMenu = document.getElementById('clockSkipMenu');
    const plus1hBtn = document.getElementById('clockPlus1hBtn');
    const plus4hBtn = document.getElementById('clockPlus4hBtn');
    const plus1dBtn = document.getElementById('clockPlus1dBtn');
    const plus1wBtn = document.getElementById('clockPlus1wBtn');
    const plus1moBtn = document.getElementById('clockPlus1moBtn');
    const nextEventBtn = document.getElementById('clockNextEventBtn');

    const closeSkipMenu = () => {
      if (skipMenu) skipMenu.hidden = true;
      if (skipMenuBtn) skipMenuBtn.setAttribute('aria-expanded', 'false');
    };
    skipMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!skipMenu) return;
      const open = skipMenu.hidden;
      skipMenu.hidden = !open;
      skipMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (!skipMenu || skipMenu.hidden) return;
      if (!skipMenu.contains(e.target) && e.target !== skipMenuBtn) closeSkipMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeSkipMenu();
    });

    const ICON_PAUSE_SVG = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx="0.8"/><rect x="7" y="1.5" width="3" height="9" rx="0.8"/></svg>';
    const ICON_PLAY_SVG = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M2.5 1.5L10.2 6L2.5 10.5V1.5Z"/></svg>';

    const syncClockUi = () => {
      try { ensureDriverBoard(repo.state, terminals, repo.state.sim_clock?.sim_time_min || 0); } catch (_) {}
      const clk = repo.ensureClockState();
      if (readoutEl) readoutEl.textContent = formatSimClock(clk.sim_time_min, false);
      const absDay = Math.max(0, Math.floor((Number(clk.sim_time_min) || 0) / 1440));
      if (absDay !== lastBadgeAbsDay) {
        lastBadgeAbsDay = absDay;
        const cal = calendarFromAbsDay(absDay);
        if (seasonBadgeEl) {
          const s = getSeasonForMonth(cal.monthIdx);
          seasonBadgeEl.textContent = `${s.icon} ${s.name}`;
          seasonBadgeEl.className = `season-badge season-${s.id}`;
          seasonBadgeEl.title = `${s.marketNote} (${s.monthMultiplier.toFixed(2)}x)`;
        }
        if (ntdawBannerEl) {
          const hCtx = getActiveHolidayContext(absDay);
          ntdawBannerEl.classList.toggle('hidden', !hCtx.ntdawActive);
        }
      }
      if (dotEl) {
        dotEl.classList.toggle('running', !clk.is_paused);
        dotEl.classList.toggle('paused', Boolean(clk.is_paused));
      }
      if (toggleBtn) {
        toggleBtn.innerHTML = clk.is_paused ? ICON_PLAY_SVG : ICON_PAUSE_SVG;
        const lbl = clk.is_paused ? 'Resume simulation clock' : 'Pause simulation clock';
        toggleBtn.title = lbl;
        toggleBtn.setAttribute('aria-label', lbl);
      }
      if (scaleSel) scaleSel.value = String(clk.time_scale || 1);
      const hasActiveWash = (repo.state.equipment_units || []).some((u) => Boolean(u.active_wash));
      const hasActiveMaint = (repo.state.equipment_units || []).some((u) => Boolean(u.active_maintenance));
      if (nextEventBtn) nextEventBtn.disabled = (repo.state.active_dispatches || []).length === 0 && !hasActiveWash && !hasActiveMaint;
    };

    const handleSettled = (settledPlans = [], settledWashes = [], settledMaintenances = []) => {
      const parts = [];
      if (settledPlans.length > 0) {
        parts.push(`Dispatches completed: ${settledPlans.map((p) => p.plan_code).join(', ')} (units released)`);
      }
      if (settledWashes.length > 0) {
        const tankDone = settledWashes.filter((w) => w.wash_mode === 'tank_washout').map((w) => w.unit_number);
        const extDone = settledWashes.filter((w) => w.wash_mode !== 'tank_washout').map((w) => w.unit_number);
        if (tankDone.length > 0) parts.push(`Tank washout finished: ${tankDone.join(', ')} (Clean — ready to release in Wash tab)`);
        if (extDone.length > 0) parts.push(`Exterior wash finished: ${extDone.join(', ')} (ready to release in Wash tab)`);
      }
      if (settledMaintenances.length > 0) {
        const pmDone = settledMaintenances.filter((m) => m.service_mode !== 'tru_service').map((m) => m.unit_number);
        const truDone = settledMaintenances.filter((m) => m.service_mode === 'tru_service').map((m) => m.unit_number);
        if (pmDone.length > 0) parts.push(`PM service finished: ${pmDone.join(', ')} (ready to release in Maintenance tab)`);
        if (truDone.length > 0) parts.push(`TRU service finished: ${truDone.join(', ')} (ready to release in Maintenance tab)`);
      }
      if (parts.length === 0) return;
      showBanner(parts.join(' · '), 'success');
      ctx.renderAll();
    };

    if (initialSync.settledPlans.length > 0 || (initialSync.settledWashes || []).length > 0 || (initialSync.settledMaintenances || []).length > 0) {
      handleSettled(initialSync.settledPlans, initialSync.settledWashes || [], initialSync.settledMaintenances || []);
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

    const runSkipAdvance = (deltaMinutes) => {
      closeSkipMenu();
      const res = repo.advanceClock(deltaMinutes);
      const tfSkip = syncTrafficNow(true);
      syncClockUi();
      if (res.settledPlans.length > 0 || (res.settledWashes || []).length > 0 || (res.settledMaintenances || []).length > 0) {
        handleSettled(res.settledPlans, res.settledWashes, res.settledMaintenances);
      } else {
        const lbRes = repo.syncLoadBoardNow({ commodities, routing, terminals });
        const opsPanel = document.getElementById('tab-operations');
        if (opsPanel?.classList.contains('active')) {
          refreshActiveDispatchesPanel(opsPanel, ctx);
          refreshLoadBoardPanel(opsPanel, ctx, lbRes.changed);
          if (tfSkip.changed) refreshTrafficMapLayers(ctx);
        }
        if (document.getElementById('tab-fleet')?.classList.contains('active')) updateFleetLiveCells(document.getElementById('tab-fleet'), ctx);
        if (document.getElementById('tab-wash')?.classList.contains('active')) refreshWashLivePanel(document.getElementById('tab-wash'), ctx);
        if (document.getElementById('tab-maintenance')?.classList.contains('active')) refreshMaintenanceLivePanel(document.getElementById('tab-maintenance'), ctx);
      }
    };

    plus1hBtn?.addEventListener('click', () => runSkipAdvance(60));
    plus4hBtn?.addEventListener('click', () => runSkipAdvance(240));
    plus1dBtn?.addEventListener('click', () => runSkipAdvance(1440));
    plus1wBtn?.addEventListener('click', () => runSkipAdvance(10080));
    plus1moBtn?.addEventListener('click', () => {
      const curSim = Number(repo.ensureClockState().sim_time_min || 0);
      runSkipAdvance(computeNextMonthDeltaMinutes(curSim));
    });

    nextEventBtn?.addEventListener('click', () => {
      closeSkipMenu();
      const res = repo.advanceToNextEvent();
      const tfNext = syncTrafficNow(true);
      syncClockUi();
      if (res.settledPlans.length > 0 || (res.settledWashes || []).length > 0 || (res.settledMaintenances || []).length > 0) handleSettled(res.settledPlans, res.settledWashes, res.settledMaintenances);
      else if (res.advanced) {
        const lbRes = repo.syncLoadBoardNow({ commodities, routing, terminals });
        const opsPanel = document.getElementById('tab-operations');
        if (opsPanel?.classList.contains('active')) {
          refreshActiveDispatchesPanel(opsPanel, ctx);
          refreshLoadBoardPanel(opsPanel, ctx, lbRes.changed);
          if (tfNext.changed) refreshTrafficMapLayers(ctx);
        }
        if (document.getElementById('tab-fleet')?.classList.contains('active')) updateFleetLiveCells(document.getElementById('tab-fleet'), ctx);
        if (document.getElementById('tab-wash')?.classList.contains('active')) refreshWashLivePanel(document.getElementById('tab-wash'), ctx);
        if (document.getElementById('tab-maintenance')?.classList.contains('active')) refreshMaintenanceLivePanel(document.getElementById('tab-maintenance'), ctx);
      }
    });

    let clockTimerId = null;
    const scheduleNextTick = () => {
      if (clockTimerId != null) clearTimeout(clockTimerId);
      const now = Date.now();
      const delay = Math.max(120, 1000 - (now % 1000));
      clockTimerId = setTimeout(tickClock, delay);
    };

    const tickClock = () => {
      try {
        const res = repo.syncClock(Date.now());
        syncClockUi();
        if (res.settledPlans.length > 0 || (res.settledWashes || []).length > 0 || (res.settledMaintenances || []).length > 0) {
          repo.save();
          handleSettled(res.settledPlans, res.settledWashes, res.settledMaintenances);
        } else {
          const lbRes = repo.syncLoadBoardNow({ commodities, routing, terminals });
          const tfRes = syncTrafficNow(true);
          const opsPanel = document.getElementById('tab-operations');
          if (opsPanel?.classList.contains('active')) {
            refreshActiveDispatchesPanel(opsPanel, ctx);
            refreshLoadBoardPanel(opsPanel, ctx, lbRes.changed);
            if (tfRes.changed) refreshTrafficMapLayers(ctx);
          }
          const fleetPanel = document.getElementById('tab-fleet');
          if (fleetPanel?.classList.contains('active')) updateFleetLiveCells(fleetPanel, ctx);
          const washPanel = document.getElementById('tab-wash');
          if (washPanel?.classList.contains('active')) refreshWashLivePanel(washPanel, ctx);
          const maintPanel = document.getElementById('tab-maintenance');
          if (maintPanel?.classList.contains('active')) refreshMaintenanceLivePanel(maintPanel, ctx);
        }
      } catch (err) {
        console.error('[clock tick error]', err);
      } finally {
        scheduleNextTick();
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') tickClock();
      else repo.save();
    });
    let skipSaveOnUnload = false;
    window.addEventListener('beforeunload', () => { if (!skipSaveOnUnload) repo.save(); });
    scheduleNextTick();

    // Tab switching
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        const targetTab = btn.dataset.tab;
        document.getElementById(`tab-${targetTab}`).classList.add('active');
        if (dirtyTabs.has(targetTab) || targetTab === 'operations') {
          renderTab(targetTab);
        }
      });
    });

    const triggerBackupDownload = (suffix = '') => {
      const blob = new Blob([repo.exportBackupJson()], { type: 'application/json' });
      const a = document.createElement('a');
      const url = URL.createObjectURL(blob);
      a.href = url;
      const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
      a.download = `trucking-simulator-backup-${suffix ? `${stamp}-${suffix}` : new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    // New Save: confirm, auto-export old save, clear localStorage, reload into fresh state
    const newSaveBtn = document.getElementById('newSaveBtn');
    if (newSaveBtn) {
      newSaveBtn.addEventListener('click', () => {
        const ok = window.confirm('Start a new save? Your current save will be exported as a JSON backup first.');
        if (!ok) return;
        triggerBackupDownload('before-new-save');
        skipSaveOnUnload = true;
        try { localStorage.removeItem('trucking_simulator_v1_state'); } catch {}
        showBanner('Old save exported. Starting a new save…', 'info');
        setTimeout(() => window.location.reload(), 300);
      });
    }

    // Export Backup
    document.getElementById('exportBackupBtn').addEventListener('click', () => {
      triggerBackupDownload();
      showBanner('Backup exported successfully. Save it safely in user-data/ or backups/.', 'success');
    });

    // Import Backup
    document.getElementById('importBackupInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        repo.importBackupJson(text);
        if (repo.state.roadwork && Array.isArray(repo.state.roadwork.events)) applyRoadworkToGraph(roadGraph, repo.state.roadwork.events);
        if (repo.state.traffic && repo.state.traffic.last_tick_min != null) applyTrafficSnapshot(roadGraph, repo.state.traffic);
        syncTrafficNow(false);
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
    showBanner(`Failed to initialize Trucking Simulator V7: ${err.message}`, 'error');
  }
}

bootstrap();
