import {
  AppSettings,
  CarrierCustomProfile,
  CarrierId,
  CarrierProfilePreset,
  WindscribeProtocol,
} from './types';

export const CARRIER_ORDER: CarrierId[] = [
  'hamrah_aval',
  'samantel',
  'irancell',
  'rightel',
  'other',
];

export const ALL_PROTOCOLS: WindscribeProtocol[] = [
  'wireguard',
  'wstunnel',
  'stealth',
  'ikev2',
  'tcp',
  'udp',
];

export const DEFAULT_PROTOCOL_PORTS: Record<WindscribeProtocol, number[]> = {
  wireguard: [443, 53, 123, 80, 1194, 65142],
  wstunnel: [443],
  stealth: [443, 80, 587, 21, 22, 123, 8443],
  ikev2: [500],
  tcp: [443, 80, 587, 21, 22, 1194, 143],
  udp: [443, 80, 53, 1194, 123, 54783],
};

export const CARRIER_PRESETS: Record<CarrierId, CarrierProfilePreset> = {
  hamrah_aval: {
    id: 'hamrah_aval',
    nameFa: 'همراه اول',
    nameEn: 'Hamrah Aval (MCI)',
    shortLabel: 'همراه اول',
    asns: ['197207'],
    priorityProtocols: [
      { protocol: 'wireguard', port: 443 },
      { protocol: 'wireguard', port: 53 },
      { protocol: 'wstunnel', port: 443 },
      { protocol: 'stealth', port: 443 },
      { protocol: 'tcp', port: 443 },
    ],
    candidateCities: [
      'Frankfurt',
      'Berlin',
      'Amsterdam',
      'London',
      'Manchester',
      'New York',
      'Washington DC',
      'Dallas',
      'Los Angeles',
      'Miami',
      'Tokyo',
      'Zurich',
      'Vienna',
      'Bucharest',
      'Istanbul',
    ],
    guiTips: [
      {
        id: 'mci_amnezia',
        category: 'tunnel',
        badgeFa: 'عبور تونل (AmneziaWG)',
        titleFa: 'برای عبور تونل از فیلترینگ اپراتور',
        descriptionFa:
          'در برنامه Windscribe مسیر Preferences → Connection → Anti-Censorship Settings → Protocol Tweaks را روشن کنید و پروفایل Amnezia Config (AmneziaWG) را فعال نمایید.',
        pathHint: 'Preferences → Connection → Anti-Censorship Settings → Protocol Tweaks',
      },
      {
        id: 'mci_circumvent',
        category: 'app',
        badgeFa: 'دسترسی اپ (جدا از تونل)',
        titleFa: 'برای لاگین و باز شدن لیست سرورها',
        descriptionFa:
          'گزینه Circumvent Censorship را روی ON بگذارید. این گزینه مخصوص ارتباط خود برنامه Windscribe با سرورهای کنترل است و جدا از تونل عمل می‌کند.',
        pathHint: 'Preferences → Connection → Circumvent Censorship = ON',
      },
      {
        id: 'mci_dns',
        category: 'network',
        badgeFa: 'تنظیم DNS',
        titleFa: 'DNS متصل',
        descriptionFa: 'تنظیم Connected DNS را روی Auto (R.O.B.E.R.T) یا 1.1.1.1 قرار دهید.',
        pathHint: 'Preferences → Connection → Connected DNS',
      },
    ],
  },
  samantel: {
    id: 'samantel',
    nameFa: 'سامانتل',
    nameEn: 'SamanTel',
    shortLabel: 'سامانتل',
    asns: ['209596'],
    priorityProtocols: [
      { protocol: 'wireguard', port: 443 },
      { protocol: 'wireguard', port: 123 },
      { protocol: 'stealth', port: 443 },
      { protocol: 'wstunnel', port: 443 },
      { protocol: 'udp', port: 443 },
    ],
    candidateCities: [
      'Frankfurt',
      'Berlin',
      'Amsterdam',
      'London',
      'Manchester',
      'New York',
      'Washington DC',
      'Dallas',
      'Los Angeles',
      'Tokyo',
      'Zurich',
      'Paris',
      'Bucharest',
    ],
    guiTips: [
      {
        id: 'samantel_amnezia',
        category: 'tunnel',
        badgeFa: 'عبور تونل (AmneziaWG)',
        titleFa: 'فعال‌سازی Protocol Tweaks برای تونل',
        descriptionFa:
          'در Preferences → Connection → Anti-Censorship Settings گزینه Protocol Tweaks و پروفایل AmneziaWG را روشن کنید تا تونل WireGuard در رومینگ و شبکه سامانتل پایدار بماند.',
        pathHint: 'Preferences → Connection → Anti-Censorship Settings → AmneziaWG',
      },
      {
        id: 'samantel_circumvent',
        category: 'app',
        badgeFa: 'دسترسی اپ (جدا از تونل)',
        titleFa: 'روشن کردن Circumvent Censorship',
        descriptionFa:
          'گزینه Circumvent Censorship = ON را برای دسترسی پایدار خود برنامه Windscribe، لاگین و دریافت لیست سرورها فعال کنید.',
        pathHint: 'Preferences → Connection → Circumvent Censorship = ON',
      },
      {
        id: 'samantel_mtu',
        category: 'network',
        badgeFa: 'تنظیم MTU',
        titleFa: 'تنظیم Packet Size / MTU روی Auto',
        descriptionFa:
          'اندازه بسته (Packet Size / MTU) را روی Auto قرار دهید تا با تغییرات رومینگ ملی سامانتل سازگار باشد.',
        pathHint: 'Preferences → Connection → Packet Size = Auto',
      },
    ],
  },
  irancell: {
    id: 'irancell',
    nameFa: 'ایرانسل',
    nameEn: 'Irancell (MTN)',
    shortLabel: 'ایرانسل',
    asns: ['44244'],
    priorityProtocols: [
      { protocol: 'wireguard', port: 443 },
      { protocol: 'wireguard', port: 65142 },
      { protocol: 'ikev2', port: 500 },
      { protocol: 'wstunnel', port: 443 },
      { protocol: 'stealth', port: 443 },
    ],
    candidateCities: [
      'Frankfurt',
      'Berlin',
      'Amsterdam',
      'London',
      'Manchester',
      'New York',
      'Miami',
      'Dallas',
      'Los Angeles',
      'Tokyo',
      'Vienna',
      'Zurich',
      'Istanbul',
    ],
    guiTips: [
      {
        id: 'irancell_amnezia',
        category: 'tunnel',
        badgeFa: 'عبور تونل (AmneziaWG)',
        titleFa: 'فعال‌سازی Protocol Tweaks (پروفایل سبک‌تر)',
        descriptionFa:
          'در Preferences → Connection → Anti-Censorship Settings گزینه Protocol Tweaks (AmneziaWG) را با پروفایل سبک‌تر/پیش‌فرض روشن کنید تا روی شبکه ایرانسل کمترین افت سرعت را داشته باشد.',
        pathHint: 'Preferences → Connection → Anti-Censorship Settings → AmneziaWG',
      },
      {
        id: 'irancell_circumvent',
        category: 'app',
        badgeFa: 'دسترسی اپ (جدا از تونل)',
        titleFa: 'روشن کردن Circumvent Censorship',
        descriptionFa:
          'گزینه Circumvent Censorship = ON را برای باز شدن لیست سرورها و ارتباط API خود برنامه Windscribe فعال کنید.',
        pathHint: 'Preferences → Connection → Circumvent Censorship = ON',
      },
      {
        id: 'irancell_mtu',
        category: 'network',
        badgeFa: 'بهینه‌سازی پکت‌لاس',
        titleFa: 'تنظیم Packet Size / MTU روی 1280 در صورت پکت‌لاس',
        descriptionFa:
          'اگر در شبکه 4G/5G ایرانسل با باز نشدن صفحات یا پکت‌لاس مواجه شدید، Packet Size / MTU را به صورت دستی روی 1280 بگذارید.',
        pathHint: 'Preferences → Connection → Packet Size = Manual (1280)',
      },
    ],
  },
  rightel: {
    id: 'rightel',
    nameFa: 'رایتل',
    nameEn: 'Rightel',
    shortLabel: 'رایتل',
    asns: ['57218', '62140'],
    priorityProtocols: [
      { protocol: 'wireguard', port: 443 },
      { protocol: 'stealth', port: 443 },
      { protocol: 'wstunnel', port: 443 },
      { protocol: 'tcp', port: 443 },
      { protocol: 'ikev2', port: 500 },
    ],
    candidateCities: [
      'Frankfurt',
      'Berlin',
      'Amsterdam',
      'London',
      'New York',
      'Washington DC',
      'Los Angeles',
      'Tokyo',
      'Zurich',
      'Vienna',
      'Bucharest',
    ],
    guiTips: [
      {
        id: 'rightel_amnezia',
        category: 'tunnel',
        badgeFa: 'عبور تونل (AmneziaWG)',
        titleFa: 'فعال‌سازی Protocol Tweaks (AmneziaWG) برای تونل',
        descriptionFa:
          'در بخش Preferences → Connection → Anti-Censorship Settings قابلیت Protocol Tweaks و پروفایل AmneziaWG را فعال کنید تا ترافیک تونل از اختلالات UDP عبور کند.',
        pathHint: 'Preferences → Connection → Anti-Censorship Settings → AmneziaWG',
      },
      {
        id: 'rightel_circumvent',
        category: 'app',
        badgeFa: 'دسترسی اپ (جدا از تونل)',
        titleFa: 'روشن کردن Circumvent Censorship',
        descriptionFa:
          'برای دسترسی خود اپلیکیشن Windscribe و به‌روزرسانی لیست سرورها، Circumvent Censorship = ON را فعال نگه دارید.',
        pathHint: 'Preferences → Connection → Circumvent Censorship = ON',
      },
      {
        id: 'rightel_fallback',
        category: 'network',
        badgeFa: 'جایگزین ضد‌محدودیت',
        titleFa: 'اولویت Stealth و WStunnel در صورت اختلال UDP',
        descriptionFa:
          'در ساعات شلوغی یا محدودیت UDP روی رایتل، پروتکل‌های Stealth:443 و WStunnel:443 پایداری بالاتری دارند.',
        pathHint: 'Stealth:443 / WStunnel:443',
      },
    ],
  },
  other: {
    id: 'other',
    nameFa: 'اینترنت ثابت / سایر',
    nameEn: 'Fixed ISP / Wi-Fi',
    shortLabel: 'سایر',
    asns: [],
    priorityProtocols: [
      { protocol: 'wireguard', port: 443 },
      { protocol: 'wireguard', port: 53 },
      { protocol: 'wstunnel', port: 443 },
      { protocol: 'stealth', port: 443 },
      { protocol: 'ikev2', port: 500 },
    ],
    candidateCities: [
      'Frankfurt',
      'Berlin',
      'Amsterdam',
      'London',
      'Manchester',
      'New York',
      'Washington DC',
      'Dallas',
      'Los Angeles',
      'Miami',
      'Tokyo',
      'Zurich',
      'Vienna',
      'Istanbul',
    ],
    guiTips: [
      {
        id: 'other_amnezia',
        category: 'tunnel',
        badgeFa: 'عبور تونل (AmneziaWG)',
        titleFa: 'فعال‌سازی Protocol Tweaks (AmneziaWG)',
        descriptionFa:
          'برای عبور تونل در شبکه‌های ADSL/VDSL/FTTH ایران، گزینه Protocol Tweaks را با پروفایل AmneziaWG روشن کنید.',
        pathHint: 'Preferences → Connection → Anti-Censorship Settings → AmneziaWG',
      },
      {
        id: 'other_circumvent',
        category: 'app',
        badgeFa: 'دسترسی اپ (جدا از تونل)',
        titleFa: 'روشن کردن Circumvent Censorship',
        descriptionFa:
          'گزینه Circumvent Censorship = ON را برای ارتباط خود برنامه Windscribe و لاگین فعال نمایید.',
        pathHint: 'Preferences → Connection → Circumvent Censorship = ON',
      },
      {
        id: 'other_dns',
        category: 'network',
        badgeFa: 'تنظیم DNS و MTU',
        titleFa: 'DNS و MTU خودکار',
        descriptionFa: 'تنظیم Connected DNS روی Auto (R.O.B.E.R.T) و Packet Size روی Auto توصیه می‌شود.',
        pathHint: 'Preferences → Connection',
      },
    ],
  },
};

export function createDefaultCarrierProfiles(): Record<CarrierId, CarrierCustomProfile> {
  return {
    hamrah_aval: {
      priorityProtocols: CARRIER_PRESETS.hamrah_aval.priorityProtocols.map((p) => ({ ...p })),
      candidateCities: [...CARRIER_PRESETS.hamrah_aval.candidateCities],
    },
    samantel: {
      priorityProtocols: CARRIER_PRESETS.samantel.priorityProtocols.map((p) => ({ ...p })),
      candidateCities: [...CARRIER_PRESETS.samantel.candidateCities],
    },
    irancell: {
      priorityProtocols: CARRIER_PRESETS.irancell.priorityProtocols.map((p) => ({ ...p })),
      candidateCities: [...CARRIER_PRESETS.irancell.candidateCities],
    },
    rightel: {
      priorityProtocols: CARRIER_PRESETS.rightel.priorityProtocols.map((p) => ({ ...p })),
      candidateCities: [...CARRIER_PRESETS.rightel.candidateCities],
    },
    other: {
      priorityProtocols: CARRIER_PRESETS.other.priorityProtocols.map((p) => ({ ...p })),
      candidateCities: [...CARRIER_PRESETS.other.candidateCities],
    },
  };
}

export function createDefaultSettings(): AppSettings {
  return {
    cliPath: '',
    theme: 'dark',
    minimizeToTray: true,
    scanConnectTimeoutSec: 14,
    quickScanCount: 3,
    deepScanCount: 6,
    carrierProfiles: createDefaultCarrierProfiles(),
    checkedGuiTips: {},
    autoCheckUpdates: true,
    updateRepo: 'amirabbassaberi6-sys/windguide',
  };
}

export function formatProtocolLabel(protocol: string): string {
  switch (protocol.toLowerCase()) {
    case 'wireguard':
      return 'WireGuard';
    case 'wstunnel':
      return 'WStunnel';
    case 'stealth':
      return 'Stealth';
    case 'ikev2':
      return 'IKEv2';
    case 'tcp':
      return 'TCP';
    case 'udp':
      return 'UDP';
    default:
      return protocol;
  }
}
