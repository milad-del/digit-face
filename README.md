# Digit Face

**Digit Face** یک وب‌اپ (PWA) است که هر عکس پرتره را به تصویری هنری از جنس حروف، نشانه و ذرات تبدیل می‌کند؛ همه‌چیز داخل مرورگر خود کاربر پردازش می‌شود و هیچ عکسی به سرور فرستاده نمی‌شود.

**نسخهٔ زنده (GitHub Pages):** <https://milad-del.github.io/digit-face/>

![نمای کلی ۱۷ سبک روی پرترهٔ نمونه](samples/overview.jpg)

> همهٔ تصاویر این صفحه با پرترهٔ نمونهٔ خود برنامه (دکمهٔ *Try a sample portrait*) و با تنظیمات پیش‌فرض (موتور Advanced، جزئیات ۱۰۰، کنتراست ۷۲) ساخته شده‌اند.

## نمونه‌ها

| | | |
|:---:|:---:|:---:|
| ![Letters](samples/letters.webp) **Letters** — حروف با توجه به تیرگی و جهت لبه | ![Stipple](samples/stipple.webp) **Stipple** — دانه‌های نرم و پیوسته | ![Mosaic](samples/mosaic.webp) **Mosaic** — مربع‌های کاشی‌کاری |
| ![Lines](samples/lines.webp) **Lines** — خطوط افقی با ضخامت متناسب با تن | ![Halftone](samples/halftone.webp) **Halftone** — نقطه‌های چاپی | ![Stars](samples/stars.webp) **Stars** — ستاره‌های تُنال |
| ![Matrix](samples/matrix.webp) **Matrix** — باران کاراکترها | ![Persian](samples/persian.webp) **Persian** — حروف فارسی | ![Cyber](samples/cyber.webp) **Cyber** — بلوک‌های نئونی |
| ![Glitch](samples/glitch.webp) **Glitch** — جدا‌شدگی کانال‌های رنگی | ![Watercolor](samples/watercolor.webp) **Watercolor** — لکه‌های آبرنگی | ![Rings](samples/rings.webp) **Rings** — حلقه‌های هم‌مرکز |

۱۷ سبک کامل: `letters`, `stipple`, `particles`, `mosaic`, `lines`, `diamonds`, `stitch`, `stars`, `rings`, `matrix`, `glitch`, `cyber`, `watercolor`, `halftone`, `binary`, `persian`, `custom` (متن دلخواه).

## امکانات

- **۱۷ سبک رندر** با پیش‌نمایش زنده. سبک‌های متنی (Letters، Custom) بر اساس تیرگی و جهت لبه حرف انتخاب می‌کنند؛ Matrix، Binary و Persian از الفبای ثابت با قلم و ضخامتِ وابسته به تن استفاده می‌کنند.
- **دو موتور رندر:** `Classic` (سبک و سریع) و `Advanced` (تشخیص چهره و ۶۸ نقطهٔ صورت روی دستگاه با pico.js و face-api.js داخل پوشهٔ `vendor` — بدون نیاز به اینترنت یا سرور).
- **مدیریت ناحیهٔ چهره:** تشخیص چند چهره، تمرکز روی یک نفر، زوم خودکار، افزایش جزئیات چشم و لب، حذف پس‌زمینه به‌صورت نرم (Soft cutout).
- **کالیبراسیون تن:** برای هر سبک، منحنی پاسخ جوهر به‌صورت تجربی اندازه‌گیری می‌شود تا روشنایی تصویر در تمام پله‌ها نرم و پیوسته بماند (بدون کلیپ‌شدن پوست روشن یا تیره‌شدن افراطی چشم و لب).
- **رندر با WebGL2** (`dgl`) برای صحنه‌های پرتراکم، با فالبک نرم‌افزاری؛ انفجار ذرات هنگام تغییر سبک، تبدیل ذره‌ای بین دو عکس (Particle morph) و موج لمسی.
- **واکنش به موسیقی:** فایل صوتی محلی پخش کنید و تصویر با فرکانس‌های بم حرکت می‌کند.
- **خروجی:** ذخیره به‌صورت PNG و ضبط ویدئوی WebM (بدون صدا)، مقایسهٔ قبل/بعد، Preset و Undo/Redo.
- **PWA و آفلاین:** سرویس‌ورکر فایل‌های برنامه را کش می‌کند و بعد از اولین بازدید، بدون اینترنت هم اجرا می‌شود.
- **نسخهٔ اندروید:** همان وب‌اپ با Capacitor بسته‌بندی شده و APK امضاشدهٔ آن در ریشهٔ مخزن قرار دارد: [DigitFace-1.0.apk](DigitFace-1.0.apk).

## اجرا

برای اجرا کافی است پوشهٔ پروژه با یک وب‌سرور ساده سرو شود؛ `index.html` به فایل‌های `vendor/` و JS/CSS کنار خودش نیاز دارد. برای کش آفلاین و نصب PWA باید از HTTPS یا `localhost` استفاده شود.

```bash
# نمونه با Node
npx serve .
# یا هر وب‌سرور استاتیک دیگر، مثلاً پایتون
python3 -m http.server 8080
```

فونت‌های وب در صورت دسترسی از Google Fonts بارگذاری می‌شوند؛ در نسخهٔ اندروید فونت‌ها محلی هستند.

## ساختار پروژه

```
index.html            صفحهٔ اصلی، پنل‌ها و قالب
app.js                موتور اصلی: گرید، کالیبراسیون تن، رندر، انیمیشن‌ها، خروجی
studio.js             نشانه‌های سبک‌های Glitch/Cyber/Halftone/Watercolor و...
advanced.js           موتور Advanced و تحلیل چهره/نور
portrait.js           ماسک چهره، Blur و Soft cutout
motion.js             انیمیشن‌ها و Particle morph
controls.js           اتصال کنترل‌های رابط کاربری
studio.css            استایل‌ها
sw.js                 سرویس‌ورکر (کش آفلاین)
vendor/               pico.js، face-api.js (landmarks) و مدل‌ها — MIT
samples/              نمونه رندرها با پرترهٔ نمونه (همین README)
tests/                آزمون‌های خودکار (مرورگر/Playwright)
mobile/               پروژهٔ Capacitor برای اندروید (آیکون، اسپلش، اسکریپت بیلد)
```

## آزمون‌ها

```bash
node tests/sw.mjs          # بررسی سرویس‌ورکر و کش
node tests/render.mjs      # رندر همهٔ سبک‌ها (نیاز به Chrome؛ CHROME_PATH اختیاری)
```

آزمون‌های تعاملی به `playwright-core` نیاز دارند؛ آن را در یک پوشهٔ جدا نصب کنید و `NODE_PATH` را به `node_modules` آن بدهید:

```bash
node tests/browser.cjs     # تعامل کاربر با رابط
node tests/advanced.cjs    # موتور Advanced، کارایی و WebGL
node tests/offline.cjs     # کش آفلاین، Preset قدیمی، خروجی‌ها
```

برنامه در زمان اجرا هیچ وابستگی npm ندارد.

## ساخت نسخهٔ اندروید

در پوشهٔ `mobile/`:

```bash
node sync-web.mjs            # کپی وب‌اپ به mobile/www با فونت‌های محلی
npx cap sync android
node build-apk.mjs assembleRelease
```

بیلد امضاشده به فایل `mobile/keystore.properties` و کلید امضا نیاز دارد که (مثل هر پروژهٔ اندرویدی) در مخزن قرار نمی‌گیرند. خروجی APK در `mobile/android/app/build/outputs/apk/release/` ساخته می‌شود.

## نسخهٔ iOS

پروژه با Capacitor نوشته شده و افزودن پلتفرم iOS ممکن است، اما ساخت `.ipa` امضاشده فقط روی macOS با Xcode (یا CI مک ابری) و با حساب Apple Developer انجام می‌شود؛ روی ویندوز ممکن نیست.

## اعتبارها

- [pico.js](https://github.com/tehnokv/picojs) و آبشار Pico facefinder از Nenad Markus — مجوز MIT (`vendor/facefinder-LICENSE`).
- [face-api.js](https://github.com/justadudewhohacks/face-api.js) و وزن‌های ۶۸ نقطه‌ای آن — مجوز MIT (`vendor/face-api-LICENSE`).

نتایج آزمون‌ها در [QA.md](QA.md) آمده است.
