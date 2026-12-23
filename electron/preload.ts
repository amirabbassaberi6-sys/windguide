import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  BenchmarkMode,
  BenchmarkProgress,
  CarrierDetectionResult,
  CarrierId,
  CountryFilterId,
  DiagnosticLogEntry,
  ScoredRecommendation,
  ServerHistoryRecord,
  TunnelProbeResult,
  UpdaterStatus,
  WindGuideApi,
  WindscribeProtocol,
  WindscribeStatus,
} from '../shared/types';

function createSubscription<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const windGuideApi: WindGuideApi = {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  detectCarrier: (force?: boolean) => ipcRenderer.invoke('carrier:detect', Boolean(force)),
  setManualCarrier: (carrierId: CarrierId | null) =>
    ipcRenderer.invoke('carrier:set-manual', carrierId),
  getStatus: () => ipcRenderer.invoke('vpn:status'),
  getLocations: (force?: boolean) => ipcRenderer.invoke('vpn:locations', Boolean(force)),
  getPorts: (protocol: WindscribeProtocol) => ipcRenderer.invoke('vpn:ports', protocol),
  connect: (
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    options?: { connectTarget?: string; nickname?: string; isStatic?: boolean }
  ) => ipcRenderer.invoke('vpn:connect', { ...options, city, protocol, port }),
  disconnect: () => ipcRenderer.invoke('vpn:disconnect'),
  launchWindscribeApp: () => ipcRenderer.invoke('vpn:launch-app'),
  rotateIp: () => ipcRenderer.invoke('vpn:ip-rotate'),
  favoriteIp: () => ipcRenderer.invoke('vpn:ip-fav'),
  probeTunnel: () => ipcRenderer.invoke('vpn:probe-tunnel'),
  startBenchmark: (mode: BenchmarkMode, countryScope?: CountryFilterId) =>
    ipcRenderer.invoke('benchmark:start', { mode, countryScope: countryScope ?? 'all' }),
  cancelBenchmark: () => ipcRenderer.invoke('benchmark:cancel'),
  respondBenchmark: (action: 'continue' | 'stop') =>
    ipcRenderer.invoke('benchmark:respond', action),
  submitFeedback: (payload) => ipcRenderer.invoke('history:feedback', payload),
  getRecommendation: (carrierId?: CarrierId) =>
    ipcRenderer.invoke('recommendation:get', carrierId),
  updateSettings: (partial: Partial<AppSettings>) => ipcRenderer.invoke('settings:update', partial),
  pickCliPath: () => ipcRenderer.invoke('settings:pick-cli-path'),
  testCliConnection: (customPath?: string) => ipcRenderer.invoke('settings:test-cli', customPath),
  clearProLockedCities: () => ipcRenderer.invoke('history:clear-pro-locked'),
  deleteHistoryRecord: (id: string) => ipcRenderer.invoke('history:delete', id),
  exportHistory: () => ipcRenderer.invoke('history:export'),
  importHistory: () => ipcRenderer.invoke('history:import'),
  resetHistory: () => ipcRenderer.invoke('history:reset'),
  clearLogs: () => ipcRenderer.invoke('diagnostics:clear'),
  getUpdaterStatus: () => ipcRenderer.invoke('updater:status'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  cancelUpdateDownload: () => ipcRenderer.invoke('updater:cancel'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  revealDownloadedUpdate: () => ipcRenderer.invoke('updater:reveal'),
  setUpdateToken: (token: string | null) => ipcRenderer.invoke('updater:set-token', token),
  openExternalUrl: (url: string) => ipcRenderer.invoke('app:open-external', url),
  windowAction: (action) => ipcRenderer.invoke('window:action', action),

  onCarrierUpdated: (cb: (carrier: CarrierDetectionResult) => void) =>
    createSubscription('event:carrier-updated', cb),
  onStatusUpdated: (cb: (status: WindscribeStatus) => void) =>
    createSubscription('event:status-updated', cb),
  onBenchmarkProgress: (cb: (progress: BenchmarkProgress) => void) =>
    createSubscription('event:benchmark-progress', cb),
  onLogAppended: (cb: (entry: DiagnosticLogEntry) => void) =>
    createSubscription('event:log-appended', cb),
  onHistoryUpdated: (
    cb: (payload: {
      history: ServerHistoryRecord[];
      recommendation: ScoredRecommendation;
      proLockedCities: string[];
    }) => void
  ) => createSubscription('event:history-updated', cb),
  onTunnelProbeUpdated: (cb: (probe: TunnelProbeResult | null) => void) =>
    createSubscription('event:tunnel-probe-updated', cb),
  onUpdaterStatus: (cb: (status: UpdaterStatus) => void) =>
    createSubscription('event:updater-status', cb),
};

contextBridge.exposeInMainWorld('windGuide', windGuideApi);
