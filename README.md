# Configuration-for-obs — AMD (RX 5xx → RX 9000) без «мыла» в Warframe

Готовые настройки OBS Studio под видеокарты AMD — от RX 570/580 (Polaris)
до RX 9070 XT (RDNA 4): чтобы картинка **не рассыпалась на блоки при резких
движениях** (буллет-джампы, бой с частицами в Warframe), с гибкой настройкой
под вашу карту/площадку/аплоад и с поддержкой мультистрима на Twitch + Kick + YouTube.

> Честно про физику: ни один пресет не отменит кап Twitch 6000 kbps и законы
> сжатия. Этот пак делает три вещи: (1) не тратит биты впустую — правильное
> разрешение под битрейт, B-frames + Pre-Analysis/AdaptiveMiniGOP на RDNA2+,
> AV1 на RDNA3/4 для YouTube; (2) не превышает ваш аплоад; (3) даёт быстрый
> тест «что именно ломается» до того, как вы полезете в ползунки.

## Быстрый старт (выберите один способ)

### Способ 1 — готовый пресет (OBS 31+, Windows)
В папке [`presets/`](presets/) лежат импортируемые профили. OBS → **Профиль → Импорт** →
выбрать папку → выбрать профиль → **Настройки → Stream** → вставить свой stream key
(в пресетах ключа нет намеренно — не коммитьте ключи в git!).

| Папка | Для кого |
|---|---|
| `AMD_polaris_h264_1280x72060_twitch_Warframe` | RX 470/480/570/**580**/590, Twitch 720p60 |
| `AMD_rdna1_h264_1280x72060_twitch_Warframe` | RX 5500–**5700 XT**, Twitch 720p60 |
| `AMD_rdna2_h264_1920x108060_twitch_Warframe` | RX **6600–6900 XT**, Twitch 1080p60, bf=2 + Pre-Analysis |
| `AMD_rdna2_h264_1280x72060_twitch_Warframe` | то же, но 720p60 — часто чище в движении Warframe |
| `AMD_rdna3_h264_1920x108060_twitch_Warframe` | RX **7600–7900 XTX**, Twitch 1080p60 |
| `AMD_rdna3_av1_2560x144060_youtube_Warframe` | RX 7000, YouTube AV1 1440p60 (холст 1440p!) |
| `AMD_rdna4_h264_1920x108060_twitch_Warframe` | RX **9060 XT/9070 XT**, Twitch 1080p60 |
| `AMD_rdna4_av1_1920x108060_youtube_Warframe` | RX 9000, YouTube AV1 1080p60 |
| `AMD_rdna2_h264_1280x72060_multistream_Warframe` | общий энкодер Twitch+Kick+YouTube (см. мультистрим ниже) |

В каждой папке: `basic.ini`, `streamEncoder.json`, `recordEncoder.json`,
`service.json` (заглушка без ключа) и **`НАСТРОЙКИ.txt`** — все значения
человеческим языком + предупреждения именно под этот пресет.

### Способ 2 — генератор под вашу сборку (рекомендуется)
```bash
python3 generator/generate.py --gpu rx6700xt --platform twitch \
    --motion warframe --resolution 720p60 --upload 25 --out ./out
python3 generator/generate.py --interactive   # мастер вопросов в консоли
python3 generator/generate.py --list          # все матрицы: GPU, площадки, разрешения
```
Флаги: `--gpu rx580|rx5700xt|rx6700xt|rx7800xt|rx9070xt` (или поколение),
`--platform twitch|youtube|kick|multistream`, `--targets twitch,kick,youtube`,
`--motion calm|fast|warframe`, `--resolution 720p60|900p60|1080p60|1440p60`,
`--upload <Мбит/с>` (битрейт обрежется до 75% аплоада), `--codec auto|h264|hevc|av1`,
`--canvas 2560x1440`, `--bitrate`, `--rate-control`, `--print-only` (только расчёт).
Python 3.9+, зависимостей нет.

### Способ 3 — Lua-скрипт внутри OBS («плагин»)
[`scripts/amd_warframe_optimizer.lua`](scripts/amd_warframe_optimizer.lua):
OBS → Инструменты → Скрипты → «+» → выбрать файл. Появятся списки:
поколение GPU / площадка / движение (Warframe) / разрешение / кодек / аплоад
и кнопка **«Применить к AMD-энкодеру OBS»**. Скрипт считает те же значения,
что генератор (CBR, keyint 2, bf/Pre-Analysis по поколению, `ffmpeg_opts`
для Warframe на RDNA2+), пишет их в AMD-энкодер и честно ругается в лог,
если стрим активен. **Скрипт не меняет сам кодек энкодера** — выберите
AMD HW H.264/HEVC/AV1 в Настройки → Вывод → Advanced заранее.

## Личный набор под конкретную сборку

Собрана связка **RX 6700 XT + Twitch + аплоад ~90 Мбит/с + монитор 1080p144, стрим по кабелю** —
три профиля A/B/C на тест — по итогам теста финальным выбран **900p60** (1080p60 сыплется, 720p60 слишком мягко) — и пошаговая инструкция:
[`personal/PERSONAL-RX6700XT-Twitch.md`](personal/PERSONAL-RX6700XT-Twitch.md).
Главный вывод под эту сборку: аплоад не является узким местом (стрим занимает ~7% канала),
упираемся в кап Twitch 6000 kbps — от стартовых 1080p60 (0.048 бит/пиксель, сыплется) тест привёл к финальному 900p60
(0.069 бит/пиксель, в движении чисто) вместо слишком мягкого 720p60. Отдельно: OBS остаётся на 60 fps (мониторные 144 Гц —
только для игры, кап Warframe — 120 fps под запас GPU для OBS).

## Ключевые настройки (если делать вручную, без пресета)

- **Вывод → Advanced**: энкодер `AMD HW H.264 (AVC)`; **CBR**; **Keyframe 2 c**;
  **Profile High**; аудио **160 kbps AAC 48 kHz**; Rescale Output — выкл.
- **Warframe на RDNA2+ (RX 6000+)**: Preset **Quality**, **B-frames 2**,
  **Pre-Analysis ON** (OBS сам включит AdaptiveMiniGOP), в поле AMF Options:
  `bf_ref=true HighMotionQualityBoostEnable=true`.
  На RX 5xx/5700 XT B-frames нет — `bf=0`, и это нормально.
- **Видео**: холст = ваш монитор, выход по бит/пикселю (см. таблицу в доке).
  Warframe на Twitch: начните с **720p60@6000** и сравните с 1080p60 на тесте.
- **Запись**: отдельно, HEVC **CQP 20** (Polaris — H.264 CQP 18), keyint 1.
- **Снять** «enforce/apply streaming service settings», если OBS режет битрейт.
- В игре: кап FPS, **Motion Blur OFF**, частицы не выше Medium, FSR/DLSS — Quality.

Подробно, с цифрами по поколениям: [`docs/05-gpu-matrix.md`](docs/05-gpu-matrix.md).

## Мультистрим (Twitch + Kick + YouTube одновременно)

OBS сам шлёт только на одну площадку. Реальные способы — в [`docs/03-multistream.md`](docs/03-multistream.md):
1. **Плагин obs-multi-rtmp** (бесплатно): цели в доке Multiple output;
   режим *Reuse OBS encoder* — один энкодер на всех (битрейт ограничен самой
   строгой площадкой, обычно Twitch 6000/H.264); режим *standalone* — свой
   энкодер на площадку (напр. YouTube AV1 отдельно), платите GPU и аплоадом.
2. **Облачное реле** (Restream и аналоги): один поток на реле, аплоад платится один раз.
3. Twitch Enhanced Broadcasting — это **не** мультистрим, а несколько версий внутри Twitch.

Аплоад считается по всем площадкам: 3 площадки × 6160 kbps ≈ **24.6 Мбит/с**.
Генератор с `--platform multistream` посчитает это сам.

## Документация

- [`docs/01-warframe-why-blurry.md`](docs/01-warframe-why-blurry.md) — почему Warframe мылится: математика бит/пиксель + настройки игры.
- [`docs/02-warframe-test-protocol.md`](docs/02-warframe-test-protocol.md) — тест за 2 минуты: dropped vs encoding overloaded vs rendering lag.
- [`docs/03-multistream.md`](docs/03-multistream.md) — мультистрим: плагин/реле, аплоад, правила Twitch/Kick.
- [`docs/04-troubleshooting.md`](docs/04-troubleshooting.md) — типовые поломки и лечение.
- [`docs/05-gpu-matrix.md`](docs/05-gpu-matrix.md) — матрица поколений Polaris→RDNA4 и таблица битрейтов.

## Требования и честные ограничения

- **Windows + OBS 31+** для импорта профилей готовых папок (Профиль → Импорт) —
  энкодеры `*_texture_amf` это Windows/D3D11. На Linux AMD кодирует через VAAPI:
  значения из `НАСТРОЙКИ.txt` переносятся вручную, пресеты файлами не импортируются.
- Актуальные драйверы AMD Adrenalin. OBS — не Safe Mode (Help → Restart in Normal Mode),
  иначе энкодеры/скрипты могут не подгрузиться.
- Значения энкодеров сверены с исходниками OBS (`plugins/obs-ffmpeg/texture-amf.cpp`):
  `h264_texture_amf` / `h265_texture_amf` / `av1_texture_amf`,
  поля `rate_control, bitrate, cqp, keyint_sec, preset, profile, bf, pre_analysis, ffmpeg_opts`.
  На очень старом OBS (до texture-AMF) поля частично другие — генератор предупредит в доках.
- **Stream key — это пароль.** В этом репозитории ключей нет и быть не должно.

## Тесты
```bash
python3 -m unittest discover -s tests -v
```
Проверяют: алиасы GPU, капы Twitch, bf/Pre-Analysis по поколениям, AV1 только RDNA3+/YouTube,
обрезку битрейта по аплоаду, валидность сгенерированных файлов профиля (JSON + BOM в ini как у OBS)
и отсутствие ключа в `service.json`.

## Бонус: прототип гонок `racer/`

В папке [`racer/`](racer/) лежит самодостаточная браузерная игра **WANTED HEAT** —
ночные городские гонки в духе Most Wanted (маршрут-чекпоинты, розыск, полиция)
с картинкой в вайбе NFS 2015 (мокрый асфальт, дождь, неон, фары). Работает из
превью-сервера Arena или локально (`python3 -m http.server` в папке `racer/`),
Three.js завендорен в `vendor/` — интернет не нужен. Подробности и инструкция,
как вынести папку в отдельный репозиторий: [`racer/README.md`](racer/README.md).

## Структура
```
racer/       браузерная игра WANTED HEAT (Three.js, ночной город, полиция, чекпоинты)
personal/    набор под конкретную сборку (RX 6700 XT + Twitch, монитор 1080p144, кабель) — пресеты A/B/C + инструкция
presets/     готовые импортируемые профили по поколениям (+ НАСТРОЙКИ.txt в каждом)
generator/   generate.py — генератор профиля под вашу GPU/площадку/аплоад
scripts/     amd_warframe_optimizer.lua — настройки кнопками прямо в OBS
docs/        warframe, тест-протокол, мультистрим, troubleshooting, матрица GPU
tests/       unittest для генератора
```
