export type CarrierId = 'hamrah_aval' | 'samantel_rightel' | 'irancell' | 'other';

export type CountryFilterId = 'all' | 'top5' | 'us' | 'de' | 'nl' | 'jp' | 'uk' | 'other';

export type WindscribeProtocol = 'wireguard' | 'ikev2' | 'udp' | 'tcp' | 'stealth' | 'wstunnel';

export interface ProtocolPort {
  protocol: WindscribeProtocol;
  port: number;
}

export interface GuiSettingTip {
  id: string;
  category: 'tunnel' | 'app' | 'network';
  badgeFa: string;
  titleFa: string;
  descriptionFa: string;
  pathHint?: string;
}

export interface CarrierProfilePreset {
  id: CarrierId;
  nameFa: string;
  nameEn: string;
  shortLabel: string;
  asns: string[];
  priorityProtocols: ProtocolPort[];
  candidateCities: string[];
  guiTips: GuiSettingTip[];
}

export interface CarrierCustomProfile {
  priorityProtocols: ProtocolPort[];
  candidateCities: string[];
}

export interface CarrierDetectionResult {
  carrierId: CarrierId;
  autoDetectedCarrierId: CarrierId;
  isManualOverride: boolean;
  carrierNameFa: string;
  isp: string;
  org: string;
  asn: string;
  publicIp: string;
  countryCode: string;
  providerUsed: string;
  fingerprint: string;
  detectedAt: string;
  vpnGuardActive: boolean;
  vpnGuardMessage?: string;
  connectionLabel?: string;
  bgpVerified?: boolean;
  hardwareSimCarrier?: string;
  error?: string;
  fromCache?: boolean;
}

export type VpnConnectionState =
  | 'connected'
  | 'connected_unverified'
  | 'connecting'
  | 'disconnecting'
  | 'disconnected'
  | 'unknown';

export type CliHealthIssue =
  | 'none'
  | 'not_installed'
  | 'corrupted_install'
  | 'updating'
  | 'app_not_running'
  | 'not_logged_in'
  | 'outdated_locations'
  | 'error';

export interface WindscribeStatus {
  cliInstalled: boolean;
  cliPath: string;
  appRunning?: boolean;
  loggedIn: boolean;
  state: VpnConnectionState;
  locationRaw: string;
  city: string;
  nickname: string;
  protocol: string;
  port: number | null;
  assignedIp: string;
  publicIp?: string;
  firewallState: string;
  dataUsage: string;
  unverifiedTunnel: boolean;
  networkDisruptionWarning: boolean;
  rawOutput: string;
  checkedAt: string;
  issue: CliHealthIssue;
  issueMessageFa: string;
}

export interface WindscribeLocation {
  id: string;
  region: string;
  city: string;
  nickname: string;
  /** Exact argument passed to `windscribe-cli connect -n <connectTarget>` (nickname for live datacenters, city for fallback) */
  connectTarget: string;
  country: Exclude<CountryFilterId, 'all' | 'top5'>;
  isProOnly: boolean;
  isDisabled: boolean;
  is10Gbps: boolean;
  pinnedIp?: string;
  rawLine: string;
}

export interface WindscribeStaticIp {
  city: string;
  ip: string;
  country: Exclude<CountryFilterId, 'all' | 'top5'>;
  rawLine: string;
}

export interface WindscribeFavoriteLocation {
  city: string;
  nickname: string;
  pinnedIp: string;
  rawLine: string;
}

export interface LocationsResult {
  locations: WindscribeLocation[];
  cities: string[];
  staticIps: WindscribeStaticIp[];
  favorites: WindscribeFavoriteLocation[];
  supported: boolean;
  isFallbackCatalog: boolean;
  warningMessageFa?: string;
  fetchedAt: string;
}

export interface TunnelProbeResult {
  ok: boolean;
  avgLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  jitterMs?: number | null;
  throughputMbps?: number | null;
  packetLossPct?: number;
  probesPassed: number;
  probesTotal: number;
  endpointUsed: string;
  error?: string;
  checkedAt: string;
}

export interface ServerHistoryRecord {
  id: string;
  carrierId: CarrierId;
  city: string;
  nickname?: string;
  country?: Exclude<CountryFilterId, 'all' | 'top5'>;
  protocol: WindscribeProtocol;
  port: number;
  assignedIp: string;
  /** All distinct real VPN IPs ever obtained on this server/carrier via connect, scan, or ip rotate */
  seenIps?: string[];
  avgLatencyMs: number | null;
  connectTimeMs: number | null;
  successCount: number;
  failCount: number;
  thumbsUpCount: number;
  thumbsDownCount: number;
  lastSuccessAt: string | null;
  lastTestedAt: string;
  isFavoriteIp?: boolean;
}

export interface StabilityScoreBreakdown {
  total: number;
  successPts: number;
  latencyPts: number;
  recencyPts: number;
  feedbackPts: number;
  successRatePct: number;
}

export interface ScoredRecommendation {
  carrierId: CarrierId;
  city: string;
  nickname?: string;
  protocol: WindscribeProtocol;
  port: number;
  assignedIp: string;
  avgLatencyMs: number | null;
  connectTimeMs: number | null;
  stabilityScore: number;
  scoreBreakdown: StabilityScoreBreakdown;
  isProven: boolean;
  record?: ServerHistoryRecord;
}

export type BenchmarkMode = 'quick' | 'deep';

export type BenchmarkCandidateStatus =
  | 'queued'
  | 'disconnecting'
  | 'connecting'
  | 'verifying_tunnel'
  | 'passed'
  | 'failed'
  | 'pro_locked'
  | 'cancelled';

export interface BenchmarkCandidateResult {
  id: string;
  city: string;
  nickname?: string;
  connectTarget: string;
  country: Exclude<CountryFilterId, 'all' | 'top5'>;
  protocol: WindscribeProtocol;
  port: number;
  actualProtocol?: string;
  actualPort?: number | null;
  status: BenchmarkCandidateStatus;
  assignedIp: string;
  connectTimeMs: number | null;
  avgLatencyMs: number | null;
  jitterMs?: number | null;
  throughputMbps?: number | null;
  qualityScore?: number;
  probesPassed: number;
  probesTotal: number;
  errorReason?: string;
  stabilityScore?: number;
}

export interface BenchmarkProgress {
  runId: string;
  active: boolean;
  cancelling: boolean;
  pausedForConfirmation?: boolean;
  pausedCandidate?: BenchmarkCandidateResult | null;
  remainingCount?: number;
  stoppedByUserChoice?: boolean;
  mode: BenchmarkMode;
  countryScope: CountryFilterId;
  carrierId: CarrierId;
  currentIndex: number;
  total: number;
  phaseTextFa: string;
  summaryNoteFa?: string;
  candidates: BenchmarkCandidateResult[];
  winner: BenchmarkCandidateResult | null;
  startedAt: string;
  finishedAt?: string;
}

export interface DiagnosticLogEntry {
  id: string;
  timestamp: string;
  source: 'cli' | 'carrier' | 'benchmark' | 'system';
  level: 'info' | 'success' | 'warn' | 'error';
  title: string;
  command?: string;
  durationMs?: number;
  exitCode?: number | null;
  detail?: string;
}

export type UpdaterPhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

export interface AvailableUpdateInfo {
  version: string;
  tagName: string;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  releaseUrl: string;
  assetName: string;
  assetSize: number;
  assetApiUrl: string;
  assetDownloadUrl: string;
  expectedSha256?: string;
  isPortableAsset: boolean;
}

export interface UpdaterStatus {
  phase: UpdaterPhase;
  currentVersion: string;
  installMode: 'setup' | 'portable' | 'dev';
  repo: string;
  hasSavedToken: boolean;
  checkedAt?: string;
  updateInfo: AvailableUpdateInfo | null;
  downloadProgress?: {
    percent: number;
    downloadedBytes: number;
    totalBytes: number;
    speedBytesPerSec: number;
  };
  downloadedFilePath?: string;
  verifiedSha256?: boolean;
  messageFa?: string;
  needsTokenHint?: boolean;
}

export interface AppSettings {
  cliPath: string;
  theme: 'dark' | 'light';
  minimizeToTray: boolean;
  scanConnectTimeoutSec: number;
  quickScanCount: number;
  deepScanCount: number;
  carrierProfiles: Record<CarrierId, CarrierCustomProfile>;
  checkedGuiTips: Record<string, boolean>;
  autoCheckUpdates: boolean;
  updateRepo: string;
}

export interface PersistedState {
  schemaVersion: number;
  settings: AppSettings;
  history: ServerHistoryRecord[];
  proLockedCities: string[];
  lastDetectedCarrier: CarrierDetectionResult | null;
  manualCarrierOverride: CarrierId | null;
  encryptedGithubToken?: string;
}

export interface IpActionResult {
  status: 'ok' | 'already_in_progress' | 'pro_required' | 'error';
  messageFa: string;
  newIp?: string;
  rawOutput?: string;
}

export interface ConnectResult {
  ok: boolean;
  status: WindscribeStatus;
  tunnelProbe?: TunnelProbeResult;
  proLocked?: boolean;
  connectTimeMs: number;
  errorFa?: string;
}

export interface CliTestResult {
  ok: boolean;
  resolvedPath: string;
  status: WindscribeStatus;
  messageFa: string;
}

export interface BootstrapPayload {
  settings: AppSettings;
  carrier: CarrierDetectionResult;
  vpnStatus: WindscribeStatus;
  locations: LocationsResult;
  history: ServerHistoryRecord[];
  proLockedCities: string[];
  recommendation: ScoredRecommendation;
  benchmark: BenchmarkProgress | null;
  logs: DiagnosticLogEntry[];
  lastTunnelProbe: TunnelProbeResult | null;
  updater: UpdaterStatus;
}

export interface WindGuideApi {
  bootstrap: () => Promise<BootstrapPayload>;
  detectCarrier: (force?: boolean) => Promise<CarrierDetectionResult>;
  setManualCarrier: (carrierId: CarrierId | null) => Promise<CarrierDetectionResult>;
  getStatus: () => Promise<WindscribeStatus>;
  getLocations: (force?: boolean) => Promise<LocationsResult>;
  getPorts: (protocol: WindscribeProtocol) => Promise<number[]>;
  connect: (
    city: string,
    protocol: WindscribeProtocol,
    port: number,
    options?: { connectTarget?: string; nickname?: string; isStatic?: boolean }
  ) => Promise<ConnectResult>;
  disconnect: () => Promise<WindscribeStatus>;
  launchWindscribeApp: () => Promise<{ ok: boolean; messageFa: string }>;
  rotateIp: () => Promise<IpActionResult>;
  favoriteIp: () => Promise<IpActionResult>;
  probeTunnel: () => Promise<TunnelProbeResult>;
  startBenchmark: (mode: BenchmarkMode, countryScope?: CountryFilterId) => Promise<BenchmarkProgress>;
  cancelBenchmark: () => Promise<void>;
  respondBenchmark: (action: 'continue' | 'stop') => Promise<boolean>;
  submitFeedback: (payload: {
    carrierId: CarrierId;
    city: string;
    nickname?: string;
    protocol: WindscribeProtocol;
    port: number;
    assignedIp?: string;
    positive: boolean;
  }) => Promise<{ history: ServerHistoryRecord[]; recommendation: ScoredRecommendation }>;
  getRecommendation: (carrierId?: CarrierId) => Promise<ScoredRecommendation>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  pickCliPath: () => Promise<string | null>;
  testCliConnection: (customPath?: string) => Promise<CliTestResult>;
  clearProLockedCities: () => Promise<string[]>;
  deleteHistoryRecord: (id: string) => Promise<ServerHistoryRecord[]>;
  exportHistory: () => Promise<{ ok: boolean; filePath?: string; messageFa: string }>;
  importHistory: () => Promise<{
    ok: boolean;
    history?: ServerHistoryRecord[];
    messageFa: string;
  }>;
  resetHistory: () => Promise<ServerHistoryRecord[]>;
  clearLogs: () => Promise<void>;
  getUpdaterStatus: () => Promise<UpdaterStatus>;
  checkForUpdates: () => Promise<UpdaterStatus>;
  downloadUpdate: () => Promise<UpdaterStatus>;
  cancelUpdateDownload: () => Promise<UpdaterStatus>;
  installUpdate: () => Promise<{ ok: boolean; messageFa: string }>;
  revealDownloadedUpdate: () => Promise<void>;
  setUpdateToken: (token: string | null) => Promise<UpdaterStatus>;
  openExternalUrl: (url: string) => Promise<void>;
  windowAction: (action: 'minimize' | 'maximize' | 'close' | 'tray') => Promise<void>;
  onCarrierUpdated: (cb: (carrier: CarrierDetectionResult) => void) => () => void;
  onStatusUpdated: (cb: (status: WindscribeStatus) => void) => () => void;
  onBenchmarkProgress: (cb: (progress: BenchmarkProgress) => void) => () => void;
  onLogAppended: (cb: (entry: DiagnosticLogEntry) => void) => () => void;
  onHistoryUpdated: (
    cb: (payload: {
      history: ServerHistoryRecord[];
      recommendation: ScoredRecommendation;
      proLockedCities: string[];
    }) => void
  ) => () => void;
  onTunnelProbeUpdated: (cb: (probe: TunnelProbeResult | null) => void) => () => void;
  onUpdaterStatus: (cb: (status: UpdaterStatus) => void) => () => void;
}

declare global {
  interface Window {
    windGuide: WindGuideApi;
  }
}
