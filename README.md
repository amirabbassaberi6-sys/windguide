# WindGuide — دستیار هوشمند Windscribe VPN برای ویندوز ۱۱

<div dir="rtl">

**WindGuide** یک برنامه دسکتاپ سبک، مدرن و شخصی برای **Windows 11** است که به‌عنوان دستیار هوشمند کنار نسخه رسمی **Windscribe Desktop** کار می‌کند. این برنامه بدون هیچ داده ساختگی یا ماک، به‌صورت واقعی اپراتور سیم‌کارت یا اینترنت متصل‌شده به لپ‌تاپ شما را تشخیص می‌دهد، بهترین سرور، پروتکل، پورت و تنظیمات ضدفیلترینگ (AmneziaWG و Circumvent Censorship) را پیشنهاد می‌دهد، با یک کلیک از طریق `windscribe-cli.exe` اسکن واقعی تونل انجام می‌دهد و در طول زمان یاد می‌گیرد کدام سرورها روی هر اپراتور پایدارتر هستند.

### ویژگی‌های کلیدی
- **تشخیص هوشمند و دقیق اپراتورهای ایران (بازطراحی‌شده در v1.2.1):**
  - **تایید زنده BGP / RIPE NCC:** تایید مستقیم ASN و مالک واقعی IP از طریق Team Cymru DNS (بدون محدودیت نرخ CGNAT) و RIPEstat (مقاوم در برابر دیتابیس‌های قدیمی GeoIP)
  - پایش هم‌زمان آداپتورهای شبکه، نام و BSSID هات‌اسپات وای‌فای (`netsh wlan`)، مودم سیم‌کارت داخلی/USB (`netsh mbn`) و پایش ۱۵ ثانیه‌ای تغییر IP عمومی (تشخیص جابه‌جایی سیم‌کارت ۱ به ۲ روی همان هات‌اسپات گوشی!)
  - زنجیره ۶ سرویس‌دهنده GeoIP با تایم‌اوت ۵ ثانیه + مسیر اضطراری Cloudflare Trace/ipify + رد خودکار پاسخ‌های ناقص (بدون ASN و ISP)
  - محافظ اتصال فعال Windscribe و فیلترشکن‌ها/پروکسی‌های جانبی (V2Ray، Clash، Hiddify، WARP و آی‌پی‌های غیرایرانی)
  - شناسایی دقیق **همراه اول (`AS197207`)**، **ایرانسل (`AS44244` و `Iran Cell`)**، **سامانتل / رایتل (پروفایل ادغام‌شده: `AS209596`، `AS57218` و `AS62140`)** و نام فارسی سرویس‌دهنده‌های ثابت (مخابرات، شاتل/شاتل موبایل، مبین‌نت، آسیاتک، پیشگامان، های‌وب و...) + انتخاب سریع دستی
- **کنترل واقعی و امن `windscribe-cli.exe`:**
  - اجرای امن تنها با `execFile` و `windowsHide: true` (بدون باز شدن پنجره سیاه CMD)
  - صف سخت‌گیرانه FIFO با تلاش مجدد خودکار هنگام اشغال بودن CLI
  - پشتیبانی از `status` (از جمله حالت `*Connected`)، `locations`، `ports`، `connect`، `disconnect`، `ip rotate` و `ip fav`
- **اسکن هوشمند سریع و عمیق (بازطراحی‌شده در v1.2.4، v1.2.6 و v1.2.7):**
  - به محض تایید سلامت و پایداری یک آی‌پی، به آن متصل می‌ماند، اسکن را متوقف می‌کند و از کاربر می‌پرسد آیا می‌خواهد اسکن سرورهای بعدی ادامه یابد یا روی همین سرور باقی بماند
  - **اسکن سریع:** از هر کشور تا سقف **۱۰ لوکیشن** (قابل تنظیم در تنظیمات، همراه با جایگزینی خودکار سرورهای قفل‌شده Pro از همان کشور) و **اسکن عمیق:** **تمام لوکیشن‌های آن کشور** (با **چرخش هوشمند پروتکل** در صورت مسدودی یک پروتکل روی اینترنت فعلی)
  - تست دقیق تونل شامل ۱ درخواست گرم‌کردن (حذف خطای TLS اولیه) + پینگ میانه و جیتر (۳ تست در سریع، ۴ تست + تست سرعت دانلود واقعی Mbps در عمیق) و رد خودکار تونل‌های با پکت‌لاس بالا یا Blackhole
  - رتبه‌بندی بر اساس امتیاز کیفیت ترکیبی (`0–100`)، قطع/وصل بهینه بدون دستورات تکراری، توقف پایش پس‌زمینه هنگام اسکن و اتصال مجدد پشتیبان به نفر دوم در صورت خطای برنده اول
  - ذخیره اتمیک JSON بدون هیچ وابستگی بومی C++ (بدون نیاز به Visual C++ Build Tools)
- **مرورگر کامل سرورها، دیتاسنترها و آی‌پی‌ها (جدید در v1.1.0):**
  - پوشش کامل تمام شهرها، دیتاسنترها (Nickname) و رنج‌های IP واقعی کشورهای **آمریکا**، **آلمان**، **هلند**، **ژاپن** و **انگلیس** (به‌همراه سایر کشورهای حساب Windscribe شما)
  - خواندن زنده `windscribe-cli locations`، `locations fav` (آی‌پی‌های پین‌شده) و `locations static` (آی‌پی‌های ثابت Pro) + ثبت خودکار تمام آی‌پی‌های واقعی دریافتی در هر اتصال و تعویض IP (`ip rotate`)
  - امکان **اسکن هوشمند اختصاصی هر کشور** (مثلاً فقط آمریکا، فقط آلمان، فقط ژاپن یا هر ۵ کشور منتخب)
- **بررسی، دانلود و نصب آپدیت از درون برنامه (جدید در v1.2.0):**
  - بررسی خودکار و دستی آخرین نسخه منتشرشده در GitHub Releases همراه با تشخیص هوشمند نوع نصب (`NSIS Setup` یا `Portable`)
  - دانلود مستقیم داخل برنامه با نوار پیشرفت زنده، نمایش سرعت، دکمه لغو و **تایید امنیتی SHA-256**
  - نصب مستقیم و راه‌اندازی مجدد از درون برنامه (هم برای فایل نصبی و هم جایگزینی خودکار نسخه پرتابل) + پشتیبانی امن از ریپوزیتوری خصوصی با رمزنگاری Windows DPAPI
- **طراحی ۱۰۰٪ آفلاین، مینیمال و خلاقانه (بازطراحی‌شده در v1.3.0):**
  - صفحه اصلی فوق‌ساده با **دکمه دایره‌ای مرکزی (Power Orb)** برای اتصال/قطع تک‌کلیکی، تغییر رنگ و انیمیشن زنده بر اساس وضعیت، و دسترسی آسان به راهنمای Windscribe و انتخاب دستی تنها در صورت نیاز
  - منوی شناور ۵ بخشی ساده (`خانه`، `سرورها`، `تاریخچه`، `گزارش`، `تنظیمات`) + پنجره تایید خوانا برای توقف/ادامه اسکن روی هر آی‌پی سالم
  - فونت فارسی `@fontsource/vazirmatn` کاملاً داخل باندل برنامه (بدون وابستگی به CDN)، حالت تیره و روشن، پنجره بدون کادر اختصاصی و آیکون System Tray زنده

### پیش‌نیازها (Windows 11)
1. **Node.js 20+** (توصیه: Node.js 22 LTS)
2. نصب بودن **Windscribe Desktop** (نسخه جدید با پشتیبانی کامل `windscribe-cli.exe`) و ورود به حساب کاربری در آن

### اجرای محیط توسعه (Development)
```powershell
npm install
npm run dev
```

### ساخت فایل نصبی و پرتابل ویندوز ۱۱ (Build `.exe`)
```powershell
npm run build:win
```
خروجی در پوشه `release/` ساخته می‌شود و شامل هر دو فایل زیر است:
- **فایل نصبی (NSIS Installer):** `WindGuide-1.3.1-x64-Setup.exe`
- **نسخه پرتابل (Portable):** `WindGuide-1.3.1-x64-Portable.exe`

</div>

---

## English Quick Guide

**WindGuide** is a lightweight, personal **Windows 11** desktop companion and real CLI controller for the official **Windscribe VPN** app, tailored for Iranian mobile carriers (Hamrah Aval, SamanTel, Irancell, Rightel) and fixed ISPs.

### Technical Highlights
- **100% Real Execution:** Zero mocked pings, IPs, or statuses. Every check runs live against `windscribe-cli.exe`, a 5-provider CGNAT-safe IP/ASN chain, and real Node.js `HTTP 204` end-to-end tunnel verification probes.
- **Zero Native C++ Modules:** Uses Node's built-in `fs/promises` atomic JSON persistence (`.tmp` write + `rename()`) inside `app.getPath('userData')` — no `node-gyp` or Visual Studio Build Tools needed on Windows.
- **100% Offline Bundled Assets:** Persian UI font (`@fontsource/vazirmatn`) is bundled locally into the Vite build with system monospace (`Cascadia Code`, `Consolas`) for IPs, ASNs, ports, and CLI diagnostics.
- **Strict Electron Security:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and typed `preload.ts` (`window.windGuide`).

### Commands
```bash
# Install dependencies
npm install

# Run in development mode (Vite + TypeScript watch + Electron)
npm run dev

# Typecheck all TypeScript (renderer + Electron main/preload + shared)
npx tsc --noEmit

# Production build (Electron JS + Vite bundle)
npm run build

# Package Windows 11 NSIS installer (.exe) and Portable (.exe)
npm run build:win
```

### Project Structure
```text
windguide/
├── electron/
│   ├── main.ts                      # Frameless BrowserWindow, System Tray, IPC handlers
│   ├── preload.ts                   # Sandbox-safe typed window.windGuide bridge
│   └── services/
│       ├── storage.ts               # Zero-dep atomic JSON persistence
│       ├── diagnostics.ts           # Real-time CLI/API/probe ring-buffer logger
│       ├── carrierDetector.ts       # 4s interface poller, VPN guard, 5-API CGNAT fallback
│       ├── windscribeCli.ts         # execFile(windowsHide:true) + FIFO queue + parsers
│       └── benchmarkEngine.ts       # Disconnect-verified state machine + real 204 probes
├── shared/
│   ├── types.ts                     # Shared domain types & IPC API contract
│   ├── presets.ts                   # Iranian carrier profiles & AmneziaWG GUI checklists
│   └── scoring.ts                   # Transparent 0-100 stability scoring engine
├── src/
│   ├── App.tsx                      # Root shell, 4-tab nav, IPC subscriptions
│   └── components/
│       ├── Titlebar.tsx             # Custom frameless Windows 11 titlebar
│       ├── DashboardTab.tsx         # Hero status cards, #1 recommendation, Smart Scan, GUI checklist
│       ├── RankingsTab.tsx          # Carrier-filtered history, stability scores, 1-click connect
│       ├── DiagnosticsTab.tsx       # Live terminal logs with copy/filter/search
│       ├── SettingsTab.tsx          # CLI picker & test, scan settings, editable carrier profiles, JSON backup
│       └── ToastStack.tsx           # Fluent toast notifications
└── build/
    ├── icon.png                     # High-res app & tray icon
    └── icon.ico                     # Multi-resolution Windows 11 executable icon
```
