#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AMD OBS Warframe Optimizer — генератор готовых профилей OBS Studio.

Генерирует папку профиля OBS (basic.ini + streamEncoder.json + recordEncoder.json
+ service.json-заглушку + человекочитаемый НАСТРОЙКИ.txt), которую можно
импортировать через OBS 31+:  Профиль -> Импорт -> выбрать папку.

Покрывает: RX 5xx (Polaris) .. RX 9000 (RDNA 4), платформы Twitch / YouTube /
Kick / мультистрим, режимы движения calm / fast / warframe_extreme.

Точные имена полей сверены с исходниками OBS (plugins/obs-ffmpeg/texture-amf.cpp,
OBS master): энкодеры h264_texture_amf / h265_texture_amf / av1_texture_amf,
поля rate_control, bitrate, cqp, keyint_sec, preset, profile, bf,
pre_analysis, ffmpeg_opts.

Запуск:
    python generator/generate.py --list
    python generator/generate.py --gpu rx6700xt --platform twitch \
        --motion warframe --resolution 720p60 --upload 25 --out ./out
    python generator/generate.py --interactive

Только стандартная библиотека, Python 3.9+.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

# --------------------------------------------------------------------------
# Матрица GPU: поколение -> возможности аппаратного энкодера AMD (VCN/AMF)
# Источники: AMF SDK / OBS wiki "AMF Options", страницы AMD по RDNA3/RDNA4.
# --------------------------------------------------------------------------

@dataclass(frozen=True)
class GpuGen:
    key: str
    name: str
    examples: str
    h264: bool = True
    hevc: bool = False
    av1: bool = False
    bframes: bool = False       # B-frames в H.264: только RDNA2+
    preanalysis: bool = False   # Pre-Analysis (+ AdaptiveMiniGOP при bf>0)
    note: str = ""


GPU_GENS: dict[str, GpuGen] = {
    "polaris": GpuGen(
        key="polaris",
        name="Polaris (RX 500 series)",
        examples="RX 470 / 480 / 570 / 580 / 590",
        hevc=False,  # HEVC-encode на Polaris формально есть, но слабый и медленный; для стрима не рекомендуем
        av1=False,
        bframes=False,
        preanalysis=False,
        note="VCN 3.x: только H.264 для стрима; B-frames не поддерживаются (OBS предупредит и сбросит bf в 0).",
    ),
    "rdna1": GpuGen(
        key="rdna1",
        name="RDNA 1 (RX 5000 series)",
        examples="RX 5500 XT / 5600 XT / 5700 / 5700 XT",
        hevc=True,
        av1=False,
        bframes=False,
        preanalysis=False,
        note="VCN 2.0: H.264 + HEVC. B-frames требуют RDNA2, Pre-Analysis не используем.",
    ),
    "rdna2": GpuGen(
        key="rdna2",
        name="RDNA 2 (RX 6000 series)",
        examples="RX 6600 / 6600 XT / 6700 XT / 6800 / 6900 XT(X)",
        hevc=True,
        av1=False,
        bframes=True,
        preanalysis=True,
        note="VCN 3.0: H.264 + HEVC, B-frames (bf 1-2) и Pre-Analysis доступны.",
    ),
    "rdna3": GpuGen(
        key="rdna3",
        name="RDNA 3 (RX 7000 series)",
        examples="RX 7600 / 7700 XT / 7800 XT / 7900 GRE / XTX",
        hevc=True,
        av1=True,
        bframes=True,
        preanalysis=True,
        note="VCN 4.0: + AV1 encode. На YouTube AV1 даёт заметно лучшую картинку на тех же kbps, чем H.264.",
    ),
    "rdna4": GpuGen(
        key="rdna4",
        name="RDNA 4 (RX 9000 series)",
        examples="RX 9060 XT / 9070 / 9070 XT",
        hevc=True,
        av1=True,
        bframes=True,
        preanalysis=True,
        note="VCN 5.0 (переработан): H.264 encode лучше, чем у RDNA3 (~+25% качества на низких битрейтах по AMD), AV1 с B-frames.",
    ),
}

# Алиасы моделей -> поколение. Пользователь может ввести почти любое имя.
GPU_ALIASES: dict[str, str] = {}


def _alias(gen: str, *names: str) -> None:
    for n in names:
        GPU_ALIASES[n.lower()] = gen


_alias("polaris", "rx470", "rx480", "rx570", "rx580", "rx590", "580", "590", "polaris")
_alias("rdna1", "rx5500", "rx5500xt", "rx5600xt", "rx5700", "rx5700xt", "5700", "5700xt", "rdna1")
_alias("rdna2", "rx6600", "rx6600xt", "rx6600m", "rx6700", "rx6700xt", "rx6700gre",
       "rx6800", "rx6800xt", "rx6900", "rx6900xt", "rx6900xtx", "6600", "6700xt", "6900xtx", "rdna2")
_alias("rdna3", "rx7600", "rx7600xt", "rx7700xt", "rx7800xt", "rx7900gre", "rx7900xt",
       "rx7900xtx", "7600", "7800xt", "7900xtx", "rdna3")
_alias("rdna4", "rx9060", "rx9060xt", "rx9070", "rx9070xt", "9070", "9070xt",
       "9070 gre", "9070gre", "rdna4", "rx9070gre")
# Прямые имена поколений тоже валидны
for k in GPU_GENS:
    GPU_ALIASES[k] = k


def resolve_gpu(value: str) -> GpuGen:
    v = re.sub(r"[^a-z0-9 ]", "", value.strip().lower()).strip()
    v_compact = v.replace(" ", "")
    for key in (v, v_compact):
        if key in GPU_ALIASES:
            return GPU_GENS[GPU_ALIASES[key]]
    # Нечёткий запасной вариант: ищем известную подстроку
    for alias, gen in GPU_ALIASES.items():
        if alias and alias in v_compact:
            return GPU_GENS[gen]
    raise SystemExit(
        f"Не понял GPU: {value!r}. Примеры: rx580, rx5700xt, rx6700xt, rx7800xt, rx9070xt "
        f"или поколение: {', '.join(GPU_GENS)}"
    )


# --------------------------------------------------------------------------
# Платформы и лимиты битрейта
# --------------------------------------------------------------------------

@dataclass(frozen=True)
class Platform:
    key: str
    name: str
    cap_kbps: int          # официальный ориентир/потолок для видео
    allows_hevc: bool = False
    allows_av1: bool = False
    rtmp_hint: str = ""
    note: str = ""


PLATFORMS: dict[str, Platform] = {
    "twitch": Platform(
        key="twitch", name="Twitch", cap_kbps=6000,
        allows_hevc=False, allows_av1=False,
        rtmp_hint="Settings > Stream > Twitch (войти в аккаунт), сервер Auto",
        note="Классический Twitch: только H.264, CBR, keyint 2, до 6000 kbps видео. "
             "HEVC/AV1 возможны только через Enhanced Broadcasting (мультитрек), вручную их здесь не включаем.",
    ),
    "kick": Platform(
        key="kick", name="Kick", cap_kbps=8000,
        allows_hevc=False, allows_av1=False,
        rtmp_hint="RTMP-адрес и ключ: Kick Dashboard > Stream Settings",
        note="Kick: только H.264 + CBR, потолок ~8000 kbps, до 1080p60.",
    ),
    "youtube": Platform(
        key="youtube", name="YouTube", cap_kbps=45000,
        allows_hevc=True, allows_av1=True,
        rtmp_hint="YouTube Studio > Go Live; для постоянного ключа используйте persistent stream key",
        note="YouTube принимает H.264 / HEVC / AV1 (Enhanced RTMP), CBR, keyint 2 (до 4). "
             "На RDNA3/4 AV1 на тех же kbps заметно чище в движении, чем H.264.",
    ),
    "multistream": Platform(
        key="multistream", name="Мультистрим (общий энкодер)", cap_kbps=6000,
        allows_hevc=False, allows_av1=False,
        rtmp_hint="Основной выход OBS -> самая строгая площадка; остальные — плагином obs-multi-rtmp или реле",
        note="Один общий энкодер обязан укладываться в самую строгую площадку (обычно Twitch 6000/H.264). "
             "Аплоад тратится на КАЖДУЮ площадку отдельно — см. docs/03-multistream.md.",
    ),
}

# Базовые битрейты видео (kbps) по разрешению. Ключ: "WxH@fps"
BASE_BITRATE_H264: dict[str, int] = {
    "1280x720@30": 3500,
    "1280x720@60": 6000,
    "1600x900@60": 6000,   # на Twitch упрёмся в кап 6000, на YouTube поднимем ниже
    "1920x1080@30": 6000,
    "1920x1080@60": 6000,
    "2560x1440@60": 16000,
}
BASE_BITRATE_EFFICIENT: dict[str, int] = {  # HEVC / AV1: то же качество при меньшем битрейте
    "1280x720@30": 2500,
    "1280x720@60": 4500,
    "1600x900@60": 5500,
    "1920x1080@30": 4500,
    "1920x1080@60": 8000,
    "2560x1440@60": 14000,
}
YOUTUBE_H264_BOOST: dict[str, int] = {  # YouTube не душит 6000, Warframe на 1080p60 хочет больше
    "1600x900@60": 7500,
    "1920x1080@60": 12000,
    "2560x1440@60": 20000,
}

RESOLUTIONS: dict[str, tuple[int, int, int]] = {
    "720p30": (1280, 720, 30),
    "720p60": (1280, 720, 60),
    "900p60": (1600, 900, 60),
    "1080p30": (1920, 1080, 30),
    "1080p60": (1920, 1080, 60),
    "1440p60": (2560, 1440, 60),
}

MOTIONS = ("calm", "fast", "warframe")


@dataclass
class Recommendation:
    gpu: GpuGen
    platform: Platform
    motion: str
    codec: str                 # h264 | hevc | av1
    encoder_id: str
    width: int
    height: int
    fps: int
    canvas_w: int
    canvas_h: int
    video_kbps: int
    audio_kbps: int = 160
    rate_control: str = "CBR"
    keyint_sec: int = 2
    preset: str = "quality"
    profile: str = "high"
    bf: int = 0
    pre_analysis: bool = False
    ffmpeg_opts: str = ""
    record_codec: str = "hevc"
    record_encoder_id: str = "h265_texture_amf"
    record_cqp: int = 20
    multistream_targets: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def upload_needed_mbps(self) -> float:
        """Минимальный устойчивый аплоад: сумма потоков / 0.75 (запас 25%)."""
        n = max(1, len(self.multistream_targets))
        total = (self.video_kbps + self.audio_kbps) * n
        if self.multistream_targets and self.platform.key == "multistream":
            # общий энкодер: битрейт один, но.upload платится за каждую площадку
            total = (self.video_kbps + self.audio_kbps) * len(self.multistream_targets)
        return round(total / 0.75 / 1000, 1)

    @property
    def bits_per_pixel(self) -> float:
        return self.video_kbps * 1000 / (self.width * self.height * self.fps)


def parse_resolution(value: str) -> tuple[int, int, int]:
    v = value.strip().lower().replace(" ", "")
    if v in RESOLUTIONS:
        return RESOLUTIONS[v]
    m = re.fullmatch(r"(\d+)x(\d+)@?(\d+)?", v)
    if m:
        w, h = int(m.group(1)), int(m.group(2))
        fps = int(m.group(3)) if m.group(3) else 60
        return w, h, fps
    raise SystemExit(f"Не понял разрешение: {value!r}. Доступно: {', '.join(RESOLUTIONS)} или формат 1920x1080@60")


def canvas_tuple(value: str) -> tuple[int, int]:
    v = value.strip().lower().replace(" ", "")
    if v in RESOLUTIONS:
        w, h, _fps = RESOLUTIONS[v]
        return w, h
    m = re.fullmatch(r"(\d+)x(\d+)", v)
    if m:
        return int(m.group(1)), int(m.group(2))
    raise SystemExit(f"Не понял холст (canvas): {value!r}. Пример: 1920x1080 или 1440p60")


def choose_codec(gpu: GpuGen, platform: Platform, requested: str, warnings: list[str]) -> str:
    req = requested.strip().lower()
    if req == "auto":
        if platform.allows_av1 and gpu.av1:
            return "av1"
        if platform.allows_hevc and gpu.hevc:
            return "hevc"
        return "h264"
    if req not in ("h264", "hevc", "av1"):
        raise SystemExit(f"Неизвестный кодек: {requested!r} (h264|hevc|av1|auto)")
    if req == "av1" and not gpu.av1:
        raise SystemExit(f"AV1 encode есть только у RDNA3/RDNA4, у {gpu.name} его нет. Выберите h264/hevc.")
    if req == "hevc" and not gpu.hevc:
        raise SystemExit(f"HEVC encode недоступен для стрима на {gpu.name}. Выберите h264.")
    if req == "av1" and not platform.allows_av1:
        warnings.append(f"{platform.name} не принимает AV1 в классическом RTMP-режиме — принудительно h264.")
        return "h264"
    if req == "hevc" and not platform.allows_hevc:
        warnings.append(f"{platform.name} не принимает HEVC в классическом RTMP-режиме — принудительно h264.")
        return "h264"
    return req


def recommend(
    gpu: GpuGen,
    platform_key: str,
    motion: str,
    resolution: str,
    upload_mbps: float | None,
    codec_req: str = "auto",
    canvas: str = "1920x1080",
    bitrate_override: int | None = None,
    rate_control: str = "CBR",
    ffmpeg_opts_override: str | None = None,
    multistream_targets: list[str] | None = None,
) -> Recommendation:
    if motion not in MOTIONS:
        raise SystemExit(f"Неизвестный режим движения: {motion!r} (calm|fast|warframe)")
    platform = PLATFORMS[platform_key]
    warnings: list[str] = []

    w, h, fps = parse_resolution(resolution)
    canvas_w, canvas_h = canvas_tuple(canvas)
    res_key = f"{w}x{h}@{fps}"

    codec = choose_codec(gpu, platform, codec_req, warnings)
    encoder_id = {"h264": "h264_texture_amf", "hevc": "h265_texture_amf", "av1": "av1_texture_amf"}[codec]

    # --- битрейт -----------------------------------------------------------
    table = BASE_BITRATE_EFFICIENT if codec in ("hevc", "av1") else BASE_BITRATE_H264
    if res_key not in table:
        raise SystemExit(f"Нет таблицы битрейта для {res_key}. Доступно: {', '.join(BASE_BITRATE_H264)}")
    video = table[res_key]
    if codec == "h264" and platform.key == "youtube" and res_key in YOUTUBE_H264_BOOST:
        video = YOUTUBE_H264_BOOST[res_key]
    if bitrate_override:
        video = int(bitrate_override)
        if video > platform.cap_kbps:
            warnings.append(
                f"Битрейт {video} выше официального капа {platform.name} ({platform.cap_kbps}). "
                f"OBS/сервис может резать или отбрасывать поток — на Twitch держите ≤6000."
            )
    else:
        video = min(video, platform.cap_kbps)

    # --- аплоад: не брать больше ~75% замеренного аплоада ------------------
    audio = 160
    if upload_mbps:
        allowed = int(upload_mbps * 1000 * 0.75) - audio
        if allowed < 1500:
            warnings.append(
                f"Аплоад {upload_mbps} Мбит/с слишком мал даже для 720p30: снизьте разрешение/FPS или улучшите канал."
            )
        elif video > allowed:
            warnings.append(
                f"Битрейт снижен с {video} до {allowed} kbps под аплоад {upload_mbps} Мбит/с "
                f"(правило 75% + аудио). Если картинка мылится — уменьшайте разрешение, а не надейтесь на кодек."
            )
            video = allowed

    # --- движок AMF ----------------------------------------------------------
    bf = 0
    pre_analysis = False
    ffmpeg_opts = ""
    if gpu.bframes and codec in ("h264", "av1"):
        bf = 2 if motion in ("fast", "warframe") else 2
    if gpu.preanalysis and codec in ("h264", "av1") and motion in ("fast", "warframe"):
        pre_analysis = True  # + bf>0 => OBS сам включит AdaptiveMiniGOP (texture-amf.cpp)
        if codec == "h264":  # bf_ref / HighMotionBoost — опции именно AVC-обёртки AMF
            ffmpeg_opts = "bf_ref=true"
            if motion == "warframe":
                ffmpeg_opts += " HighMotionQualityBoostEnable=true"
    if motion == "warframe" and codec == "h264" and not gpu.bframes:
        warnings.append(
            "На этом поколении нет B-frames и Pre-Analysis: главный рычаг — меньше пикселей на битрейт "
            "(720p60/900p60 вместо 1080p60) и честный битрейт под аплоад."
        )
    if ffmpeg_opts_override is not None:
        ffmpeg_opts = ffmpeg_opts_override

    preset = "quality"
    if gpu.key == "polaris":
        preset = "balanced"  # Quality на Polaris в движении часто не тянет 1080p60
        if (w, h, fps) == (1920, 1080, 60):
            warnings.append("Polaris + 1080p60 + Quality может давать 'Encoding overloaded'. "
                            "Для Warframe на RX 5xx надёжнее 720p60 или 1080p30.")
    if codec == "av1" and preset == "quality":
        preset = "quality"  # допустимое значение из списка UI OBS для AV1

    profile = {"h264": "high", "hevc": "main", "av1": "main"}[codec]

    if (w, h) > (canvas_w, canvas_h):
        warnings.append(f"Выходное разрешение {w}x{h} больше холста {canvas_w}x{canvas_h}: "
                        f"апскейл не добавит деталей, только сожжёт битрейт. Поднимите canvas или снизьте выход.")

    if platform.key == "twitch" and (w, h, fps) == (2560, 1440, 60):
        warnings.append("1440p60 в классическом Twitch-профиле не поддерживается как положено "
                        "(нужен Enhanced Broadcasting). Профиль всё равно сгенерирован с капом 6000 — "
                        "картинка будет кашей. Для Twitch берите ≤1080p60.")
    if motion == "warframe" and platform.key == "twitch" and (w, h) == (1920, 1080) and fps == 60:
        warnings.append("1080p60@6000 kbps для Warframe — на грани: ~0.05 бит/пиксель. "
                        "Сравните на тесте с 720p60@6000 (~0.12 бит/пиксель): в движении часто чище.")

    # --- запись: отдельный энкодер, CQP (не стримовый CBR) -------------------
    if gpu.hevc:
        record_codec, record_encoder_id, record_cqp = "hevc", "h265_texture_amf", 20
    else:
        record_codec, record_encoder_id, record_cqp = "h264", "h264_texture_amf", 18

    targets = multistream_targets or []
    if platform.key == "multistream" and not targets:
        targets = ["twitch", "kick", "youtube"]
        warnings.append("Для мультистрима не заданы площадки (--targets): по умолчанию twitch,kick,youtube. "
                        "Общий энкодер ограничен Twitch (6000/H.264), аплоад считается по всем трём.")

    return Recommendation(
        gpu=gpu, platform=platform, motion=motion, codec=codec, encoder_id=encoder_id,
        width=w, height=h, fps=fps, canvas_w=canvas_w, canvas_h=canvas_h,
        video_kbps=video, audio_kbps=audio, rate_control=rate_control.upper(),
        preset=preset, profile=profile, bf=bf, pre_analysis=pre_analysis,
        ffmpeg_opts=ffmpeg_opts, record_codec=record_codec,
        record_encoder_id=record_encoder_id, record_cqp=record_cqp,
        multistream_targets=targets, warnings=warnings,
    )


# --------------------------------------------------------------------------
# Запись файлов профиля OBS
# --------------------------------------------------------------------------

def basic_ini(rec: Recommendation, name: str) -> str:
    scaled = (rec.canvas_w, rec.canvas_h) != (rec.width, rec.height)
    sections: list[tuple[str, list[tuple[str, object]]]] = [
        ("General", [("Name", name)]),
        ("Output", [("Mode", "Advanced")]),
        ("AdvOut", [
            ("Encoder", rec.encoder_id),
            ("RecEncoder", rec.record_encoder_id),
            ("TrackIndex", 1),
            ("AudioEncoder", "ffmpeg_aac"),
            ("Track1Bitrate", rec.audio_kbps),
            ("UseRescale", "false"),
            # false = не даём OBS резать битрейт/профиль под рекомендации сервиса
            ("ApplyServiceSettings", "false"),
        ]),
        ("Video", [
            ("BaseCX", rec.canvas_w),
            ("BaseCY", rec.canvas_h),
            ("OutputCX", rec.width),
            ("OutputCY", rec.height),
            ("FPSType", 0),
            ("FPSCommon", rec.fps),
            ("ScaleType", "lanczos" if scaled else "bicubic"),
        ]),
        ("Audio", [("SampleRate", 48000), ("ChannelSetup", "Stereo")]),
    ]
    lines: list[str] = []
    for section, values in sections:
        lines.append(f"[{section}]")
        lines.extend(f"{k}={v}" for k, v in values)
        lines.append("")
    return "\n".join(lines)


def stream_encoder_settings(rec: Recommendation) -> dict[str, object]:
    s: dict[str, object] = {
        "rate_control": rec.rate_control,
        "bitrate": rec.video_kbps,
        "keyint_sec": rec.keyint_sec,
        "preset": rec.preset,
        "profile": rec.profile,
        "bf": rec.bf,
        "pre_analysis": rec.pre_analysis,
    }
    if rec.codec == "h264":
        s["cqp"] = 20  # заполняем на случай переключения на запись тем же энкодером
    if rec.ffmpeg_opts:
        s["ffmpeg_opts"] = rec.ffmpeg_opts
    return s


def record_encoder_settings(rec: Recommendation) -> dict[str, object]:
    s: dict[str, object] = {
        "rate_control": "CQP",
        "cqp": rec.record_cqp,
        "bitrate": 10000,
        "keyint_sec": 1,
        "preset": rec.preset,
        "profile": "main" if rec.record_codec in ("hevc", "av1") else "high",
    }
    if rec.record_codec == "av1":
        s["bf"] = rec.bf
    return s


def service_stub() -> dict[str, object]:
    """Заглушка без ключа: ключ в репозиторий НИКОГДА не коммитим."""
    return {
        "type": "rtmp_custom",
        "settings": {
            "bwtest": False,
            "key": "",
            "server": "",
            "service": "Custom",
        },
    }


def human_sheet(rec: Recommendation, profile_name: str) -> str:
    bpp = rec.bits_per_pixel
    warn = "\n".join(f"  ! {w}" for w in rec.warnings) if rec.warnings else "  (нет)"
    multi = ""
    if rec.multistream_targets:
        lines = ["", "МУЛЬТИСТРИМ (общий энкодер, один битрейт на все площадки):"]
        for t in rec.multistream_targets:
            p = PLATFORMS.get(t)
            if p:
                lines.append(f"  - {p.name}: {p.rtmp_hint}")
        lines.append(f"  Суммарный аплоад нужен >= ~{rec.upload_needed_mbps} Мбит/с устойчиво "
                     f"({len(rec.multistream_targets)} площадки x ({rec.video_kbps}+{rec.audio_kbps} kbps) / 0.75).")
        lines.append("  Подробно: docs/03-multistream.md (плагин obs-multi-rtmp: 'Reuse OBS encoder' / отдельный энкодер).")
        multi = "\n".join(lines)
    return f"""AMD OBS — профиль «{profile_name}»
====================================

Поколение GPU : {rec.gpu.name} ({rec.gpu.examples})
  {rec.gpu.note}
Площадка      : {rec.platform.name}
  {rec.platform.note}
  Куда вписывать ключ: {rec.platform.rtmp_hint}
Режим движения: {rec.motion}
Кодек стрима  : {rec.codec.upper()}  (энкодер OBS: {rec.encoder_id})

ВИДЕО
  Холст (Base)     : {rec.canvas_w}x{rec.canvas_h}
  Выход (Scaled)   : {rec.width}x{rec.height} @ {rec.fps} fps
  Битрейт видео    : {rec.video_kbps} kbps
  Битрейт аудио    : {rec.audio_kbps} kbps (AAC, 48 kHz стерео)
  Rate Control     : {rec.rate_control}
  Keyframe interval: {rec.keyint_sec} с
  Preset           : {rec.preset}
  Profile          : {rec.profile}
  B-frames (bf)    : {rec.bf}
  Pre-Analysis     : {'вкл' if rec.pre_analysis else 'выкл'}
  AMF ffmpeg_opts  : {rec.ffmpeg_opts or '(пусто)'}
  Бит/пиксель      : {bpp:.3f}  (ориентир: <0.07 — в движении будет мыло/блоки, 0.10+ заметно чище)
  Аплоад минимум   : ~{rec.upload_needed_mbps} Мбит/с устойчиво (75% правило)

ЗАПИСЬ (отдельный энкодер, на стрим не влияет)
  Кодек: {rec.record_codec.upper()} ({rec.record_encoder_id}), CQP {rec.record_cqp}, keyint 1 c

КАК ПРИМЕНИТЬ
  1. OBS 31+: Профиль -> Импорт -> выбрать ЭТУ папку -> выбрать профиль в меню профилей.
     Либо вручную: Настройки -> Вывод (Advanced) вписать значения выше, Настройки -> Видео —
     холст/выход/FPS, Настройки -> Вывод -> Rescale Output ВЫКЛ.
  2. Настройки -> Stream: выбрать сервис/сервер и вставить свой stream key
     (в папке лежит service.json-заглушка БЕЗ ключа — ключ в git не коммитим!).
  3. Снять галку «Apply streaming service settings» / «Enforce streaming service
     encoder settings», если OBS режет битрейт (в профиле уже ApplyServiceSettings=false).
  4. Warframe: капнуть FPS игры (например 120 или = частоте монитора), отключить
     Motion Blur в игре, Effects Intensity не выше Medium при стриме, FSR/DLSS — Quality,
     не Ultra Performance (мерцание краёв энкодер потом не починит).

ПРЕДУПРЕЖДЕНИЯ ГЕНЕРАТОРА
{warn}
{multi}

ТЕСТ ПЕРЕД ЭФИРОМ (2 минуты, см. docs/02-warframe-test-protocol.md)
  - Twitch: ключ + ?bandwidthtest=true в конце stream key — тест без выхода в эфир.
  - YouTube: непубличная трансляция.
  - Один и тот же маршрут в Warframe: булет-джампы по стартовой зоне + бой с частицами.
    Смотреть View -> Stats: dropped (сеть) vs Encoding overloaded (энкодер) vs Rendering lag (GPU).
"""


def safe_name(text: str) -> str:
    text = re.sub(r"[<>:\"/\\|?*]", "", text).strip()
    text = re.sub(r"\s+", "_", text)
    return text or "AMD_OBS_Profile"


def default_profile_name(rec: Recommendation) -> str:
    motion_tag = {"calm": "Спокойно", "fast": "Быстро", "warframe": "Warframe"}[rec.motion]
    return safe_name(
        f"AMD_{rec.gpu.key}_{rec.codec}_{rec.width}x{rec.height}{rec.fps}_{rec.platform.key}_{motion_tag}"
    )


def write_profile(rec: Recommendation, out_dir: Path, force: bool = False) -> Path:
    name = default_profile_name(rec)
    folder = out_dir / name
    if folder.exists() and not force:
        raise SystemExit(f"Папка уже существует: {folder}. Укажите другой --out или --force для перезаписи.")
    folder.mkdir(parents=True, exist_ok=True)

    # OBS пишет ini как utf-8-sig (BOM) — повторяем, чтобы импорт был родным.
    (folder / "basic.ini").write_bytes(basic_ini(rec, name).encode("utf-8-sig"))
    (folder / "streamEncoder.json").write_text(
        json.dumps(stream_encoder_settings(rec), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (folder / "recordEncoder.json").write_text(
        json.dumps(record_encoder_settings(rec), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (folder / "service.json").write_text(
        json.dumps(service_stub(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (folder / "НАСТРОЙКИ.txt").write_text(human_sheet(rec, name), encoding="utf-8")
    return folder


def print_summary(rec: Recommendation) -> None:
    print(f"GPU        : {rec.gpu.name} ({rec.gpu.examples})")
    print(f"Площадка   : {rec.platform.name} | кодек: {rec.codec} ({rec.encoder_id})")
    print(f"Видео      : {rec.width}x{rec.height}@{rec.fps}  холст {rec.canvas_w}x{rec.canvas_h}")
    print(f"Битрейт    : {rec.video_kbps} kbps видео + {rec.audio_kbps} kbps аудио, RC={rec.rate_control}, keyint={rec.keyint_sec}s")
    print(f"Preset/QP  : preset={rec.preset} profile={rec.profile} bf={rec.bf} pre_analysis={rec.pre_analysis}")
    if rec.ffmpeg_opts:
        print(f"ffmpeg_opts: {rec.ffmpeg_opts}")
    print(f"Бит/пиксель: {rec.bits_per_pixel:.3f} | аплоад минимум ~{rec.upload_needed_mbps} Мбит/с")
    if rec.multistream_targets:
        print(f"Мультистрим: {', '.join(rec.multistream_targets)} (общий энкодер)")
    for w in rec.warnings:
        print(f"  ! {w}")


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def list_all() -> None:
    print("=== GPU поколения ===")
    for g in GPU_GENS.values():
        print(f"{g.key:9} {g.name:28} {g.examples}")
        print(f"          H.264={g.h264} HEVC={g.hevc} AV1={g.av1} B-frames={g.bframes} PreAnalysis={g.preanalysis}")
    print("\n=== Площадки ===")
    for p in PLATFORMS.values():
        print(f"{p.key:13} {p.name:28} cap={p.cap_kbps} kbps HEVC={p.allows_hevc} AV1={p.allows_av1}")
    print("\n=== Разрешения ===")
    for k, (w, h, fps) in RESOLUTIONS.items():
        print(f"{k:10} {w}x{h}@{fps}  H264-база={BASE_BITRATE_H264.get(f'{w}x{h}@{fps}', '?')} kbps")
    print("\n=== Режимы движения ===")
    print("calm     — чат/с медленные игры")
    print("fast     — шутеры/гонки")
    print("warframe — Warframe: буллет-джампы, частицы, вспышки (extreme motion)")


def interactive() -> argparse.Namespace:
    def ask(prompt: str, default: str = "") -> str:
        suffix = f" [{default}]" if default else ""
        ans = input(f"{prompt}{suffix}: ").strip()
        return ans or default

    print("AMD OBS Warframe Optimizer — интерактивная настройка\n")
    gpu_raw = ask("GPU (rx580 / rx5700xt / rx6700xt / rx7800xt / rx9070xt)", "rx6700xt")
    platform = ask("Площадка (twitch / youtube / kick / multistream)", "twitch").lower()
    motion = ask("Движение (calm / fast / warframe)", "warframe").lower()
    resolution = ask("Разрешение@fps (720p60 / 900p60 / 1080p60 / 1440p60)", "1080p60")
    upload_raw = ask("Аплоад, Мбит/с (пусто = не учитывать)", "")
    codec = ask("Кодек (auto / h264 / hevc / av1)", "auto").lower()
    out_raw = ask("Папка для профиля", "./out")

    ns = argparse.Namespace(
        gpu=gpu_raw, platform=platform, motion=motion, resolution=resolution,
        upload=float(upload_raw) if upload_raw else None, codec=codec,
        canvas="1920x1080", bitrate=None, rate_control="CBR",
        ffmpeg_opts=None, targets="", out=out_raw, force=False, print_only=False,
    )
    return ns


def build_rec(args: argparse.Namespace) -> Recommendation:
    gpu = resolve_gpu(args.gpu)
    targets = [t.strip().lower() for t in args.targets.split(",") if t.strip()] if args.targets else None
    if args.platform == "multistream" and targets:
        for t in targets:
            if t not in PLATFORMS or t == "multistream":
                raise SystemExit(f"Неизвестная площадка в --targets: {t!r}. Доступно: twitch, kick, youtube")
    return recommend(
        gpu=gpu,
        platform_key=args.platform,
        motion=args.motion,
        resolution=args.resolution,
        upload_mbps=args.upload,
        codec_req=args.codec,
        canvas=args.canvas,
        bitrate_override=args.bitrate,
        rate_control=args.rate_control,
        ffmpeg_opts_override=args.ffmpeg_opts,
        multistream_targets=targets,
    )


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        description="Генератор OBS-профилей для AMD (RX 5xx..RX 9000) под Warframe и мультистрим.")
    p.add_argument("--gpu", default="rx6700xt", help="Модель/поколение: rx580, rx5700xt, rx6700xt, rx7800xt, rx9070xt или polaris/rdna1/rdna2/rdna3/rdna4")
    p.add_argument("--platform", default="twitch", choices=list(PLATFORMS), help="Основная площадка стрима")
    p.add_argument("--targets", default="", help="Для multistream: список через запятую, напр. twitch,kick,youtube")
    p.add_argument("--motion", default="warframe", choices=list(MOTIONS), help="Интенсивность движения в кадре")
    p.add_argument("--resolution", default="1080p60", help="Выход: 720p30, 720p60, 900p60, 1080p30, 1080p60, 1440p60 или 1920x1080@60")
    p.add_argument("--upload", type=float, default=None, help="Замеренный аплоад, Мбит/с (битрейт обрежется до 75%)")
    p.add_argument("--codec", default="auto", choices=["auto", "h264", "hevc", "av1"], help="Кодек стрима (auto = лучший доступный для площадки)")
    p.add_argument("--canvas", default="1920x1080", help="Холст OBS (Base Resolution), напр. 2560x1440")
    p.add_argument("--bitrate", type=int, default=None, help="Явный битрейт видео kbps (перебивает таблицу и кап — с предупреждением)")
    p.add_argument("--rate-control", default="CBR", choices=["CBR", "HQCBR", "VBR", "VBR_LAT", "HQVBR"], help="Rate control стрима")
    p.add_argument("--ffmpeg-opts", default=None, help="Своя строка AMF ffmpeg_opts (перебивает генерацию)")
    p.add_argument("--out", default="./out", help="Куда положить папку профиля")
    p.add_argument("--force", action="store_true", help="Перезаписать существующую папку профиля")
    p.add_argument("--print-only", action="store_true", help="Только показать расчёт, ничего не писать")
    p.add_argument("--interactive", action="store_true", help="Режим мастеров: вопросы в консоли")
    p.add_argument("--list", action="store_true", help="Показать матрицы GPU/площадок/разрешений и выйти")
    args = p.parse_args(argv)

    if args.list:
        list_all()
        return 0
    if args.interactive:
        args = interactive()

    rec = build_rec(args)
    print_summary(rec)
    if args.print_only:
        print("\n(--print-only: файлы не записаны)")
        return 0
    folder = write_profile(rec, Path(args.out), force=args.force)
    print(f"\nГотово: {folder}")
    print("Импорт: OBS 31+ -> Профиль -> Импорт -> выбрать эту папку. Потом вставить stream key в Настройки -> Stream.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
