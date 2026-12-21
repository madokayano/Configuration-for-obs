-- AMD Warframe Optimizer для OBS Studio (Lua-скрипт)
-- =====================================================================
-- Что делает:
--   Рассчитывает настройки AMD AMF энкодера под вашу GPU (RX 5xx..RX 9000),
--   площадку, разрешение/FPS, аплоад и интенсивность движения (Warframe) и
--   применяет их к AMD-энкодерам в OBS одной кнопкой.
--
-- Как поставить:
--   OBS -> Инструменты (Tools) -> Скрипты (Scripts) -> "+" -> выбрать этот файл.
--   В списке скриптов появятся настройки и кнопка "Применить".
--
-- Важно:
--   * Скрипт меняет ПАРАМЕТРЫ энкодера, но не сам кодек/тип энкодера в OBS.
--     Надо именно "AMD HW H.264 (AVC)" / HEVC / AV1: Настройки -> Вывод -> Advanced.
--   * Применять при ОСТАНОВЛЕННОМ стриме/записи, потом стартовать заново.
--   * OBS 31+ на Windows (texture AMF) — основной сценарий. На Linux энкодеры
--     другие (VAAPI), скрипт только покажет расчёт в лог.
--   * Значения сверены с OBS plugins/obs-ffmpeg/texture-amf.cpp:
--     rate_control, bitrate, cqp, keyint_sec, preset, profile, bf,
--     pre_analysis, ffmpeg_opts. bf>0 + Pre-Analysis => OBS сам включает
--     AdaptiveMiniGOP (мини-GOP под высокоподвижный контент).
-- =====================================================================

obs = obslua

-- ---------------------------------------------------------------------
-- Таблицы (синхронны с generator/generate.py — менять в обоих местах)
-- ---------------------------------------------------------------------
local GPU_INFO = {
    polaris = { bframes = false, av1 = false, hevc = false, preset = "balanced" },
    rdna1   = { bframes = false, av1 = false, hevc = true,  preset = "quality" },
    rdna2   = { bframes = true,  av1 = false, hevc = true,  preset = "quality" },
    rdna3   = { bframes = true,  av1 = true,  hevc = true,  preset = "quality" },
    rdna4   = { bframes = true,  av1 = true,  hevc = true,  preset = "quality" },
}

local PLATFORM_CAP = {
    twitch      = 6000,
    kick        = 8000,
    youtube     = 45000,
    multistream = 6000, -- общий энкодер ограничен самой строгой площадкой
}

local AUDIO_KBPS = 160

local current = {
    gpu_gen   = "rdna2",
    platform  = "twitch",
    motion    = "warframe",
    res       = "1920x1080@60",
    upload    = 25,
    codec_req = "auto",
}

-- ---------------------------------------------------------------------
-- Расчёт рекомендуемых параметров
-- ---------------------------------------------------------------------
local function parse_res(s)
    local w, h, fps = string.match(s, "(%d+)x(%d+)@(%d+)")
    return tonumber(w) or 1920, tonumber(h) or 1080, tonumber(fps) or 60
end

local function base_bitrate(w, h, fps, efficient, platform)
    local key = w .. "x" .. h .. "@" .. fps
    local h264_tbl = {
        ["1280x720@30"]  = 3500, ["1280x720@60"] = 6000,
        ["1600x900@60"]  = 6000, ["1920x1080@30"] = 6000,
        ["1920x1080@60"] = 6000, ["2560x1440@60"] = 16000,
    }
    local eff_tbl = {
        ["1280x720@30"]  = 2500, ["1280x720@60"] = 4500,
        ["1600x900@60"]  = 5500, ["1920x1080@30"] = 4500,
        ["1920x1080@60"] = 8000, ["2560x1440@60"] = 14000,
    }
    local yt_boost = {
        ["1600x900@60"]  = 7500, ["1920x1080@60"] = 12000, ["2560x1440@60"] = 20000,
    }
    local tbl = efficient and eff_tbl or h264_tbl
    local v = tbl[key] or 6000
    if not efficient and platform == "youtube" and yt_boost[key] then
        v = yt_boost[key]
    end
    return v
end

local function choose_codec(gpu, platform, requested)
    if requested == "av1" then
        if not gpu.av1 then return "h264", "AV1 нет на этом поколении — взят H.264" end
        if platform ~= "youtube" then return "h264", platform .. " не принимает AV1 классически — взят H.264" end
        return "av1", nil
    end
    if requested == "hevc" then
        if not gpu.hevc then return "h264", "HEVC нет на этом поколении — взят H.264" end
        if platform ~= "youtube" then return "h264", platform .. " не принимает HEVC классически — взят H.264" end
        return "hevc", nil
    end
    -- auto
    if platform == "youtube" and gpu.av1 then return "av1", nil end
    if platform == "youtube" and gpu.hevc then return "hevc", nil end
    return "h264", nil
end

local function compute_settings()
    local gpu = GPU_INFO[current.gpu_gen] or GPU_INFO.rdna2
    local w, h, fps = parse_res(current.res)
    local codec, warn_codec = choose_codec(gpu, current.platform, current.codec_req)
    local efficient = (codec == "hevc" or codec == "av1")

    local video = base_bitrate(w, h, fps, efficient, current.platform)
    local cap = PLATFORM_CAP[current.platform] or 6000
    if video > cap then video = cap end

    local upload = tonumber(current.upload) or 0
    local warn_upload = nil
    if upload > 0 then
        local allowed = math.floor(upload * 1000 * 0.75) - AUDIO_KBPS
        if allowed >= 1500 and video > allowed then
            warn_upload = string.format("Битрейт обрезан с %d до %d kbps под аплоад %s Мбит/с (75%%)", video, allowed, tostring(upload))
            video = allowed
        end
    end

    local bf = 0
    if gpu.bframes and (codec == "h264" or codec == "av1") then bf = 2 end

    local pre_analysis = false
    local ffmpeg_opts = ""
    if gpu.bframes and (current.motion == "fast" or current.motion == "warframe") and codec == "h264" then
        pre_analysis = true
        ffmpeg_opts = "bf_ref=true"
        if current.motion == "warframe" then
            ffmpeg_opts = ffmpeg_opts .. " HighMotionQualityBoostEnable=true"
        end
    elseif gpu.bframes and (current.motion == "fast" or current.motion == "warframe") and codec == "av1" then
        pre_analysis = true
    end

    local profile = "high"
    if codec ~= "h264" then profile = "main" end

    local bpp = video * 1000 / (w * h * fps)
    return {
        codec = codec, w = w, h = h, fps = fps, video = video,
        bf = bf, pre_analysis = pre_analysis, ffmpeg_opts = ffmpeg_opts,
        preset = gpu.preset, profile = profile,
        warn_codec = warn_codec, warn_upload = warn_upload, bpp = bpp,
    }
end

local function log(msg)
    obs.script_log(obs.LOG_INFO, "[AMD Warframe] " .. msg)
end

local function log_summary(s)
    log(string.format("Расчёт: кодек=%s %dx%d@%d, видео=%d kbps, аудио=%d, preset=%s, profile=%s, bf=%d, pre_analysis=%s, ffmpeg_opts=%s",
        s.codec, s.w, s.h, s.fps, s.video, AUDIO_KBPS, s.preset, s.profile, s.bf,
        tostring(s.pre_analysis), (s.ffmpeg_opts ~= "" and s.ffmpeg_opts or "(пусто)")))
    log(string.format("Бит/пиксель: %.3f", s.bpp))
    if s.warn_codec then log("ВНИМАНИЕ: " .. s.warn_codec) end
    if s.warn_upload then log("ВНИМАНИЕ: " .. s.warn_upload) end
    if current.motion == "warframe" and current.platform == "twitch" and s.w == 1920 and s.h == 1080 and s.fps == 60 then
        log("Warframe 1080p60@6000 на Twitch — на грани (~0.05 бит/пикс). Сравните с 720p60 на тесте.")
    end
end

-- ---------------------------------------------------------------------
-- Применение к энкодерам OBS
-- ---------------------------------------------------------------------
local function codec_of_encoder_id(id)
    if id == nil then return "h264" end
    local low = string.lower(id)
    if string.find(low, "av1", 1, true) then return "av1" end
    if string.find(low, "265", 1, true) or string.find(low, "hevc", 1, true) then return "hevc" end
    return "h264"
end

local function apply_to_encoder(encoder, calc)
    local id = nil
    -- obs_encoder_get_id есть в современных сборках libobs; страхуемся именем
    if obs.obs_encoder_get_id then
        local ok, v = pcall(obs.obs_encoder_get_id, encoder)
        if ok then id = v end
    end
    if id == nil and obs.obs_encoder_get_name then
        id = obs.obs_encoder_get_name(encoder)
    end
    if id == nil then return false end
    local low = string.lower(id)
    if not string.find(low, "amf", 1, true) and not string.find(low, "amd", 1, true) then
        log("Пропускаю не-AMD энкодер: " .. tostring(id))
        return false
    end

    local enc_codec = codec_of_encoder_id(id)
    local data = obs.obs_data_create()
    obs.obs_data_set_string(data, "rate_control", "CBR")
    obs.obs_data_set_int(data, "bitrate", calc.video)
    obs.obs_data_set_int(data, "keyint_sec", 2)
    obs.obs_data_set_string(data, "preset", calc.preset)
    -- profile зависит от фактического кодека энкодера, а не от целевого расчёта:
    -- H.264 = high, HEVC/AV1 = main (main10 выставит сам OBS для 10 бит)
    local enc_profile = (enc_codec == "h264") and "high" or "main"
    obs.obs_data_set_string(data, "profile", enc_profile)
    obs.obs_data_set_int(data, "cqp", 20)

    if enc_codec == "h264" or enc_codec == "av1" then
        local gpu = GPU_INFO[current.gpu_gen] or GPU_INFO.rdna2
        local bf = gpu.bframes and 2 or 0
        obs.obs_data_set_int(data, "bf", bf)
        -- AdaptiveMiniGOP в OBS включается сам при bf>0 + pre_analysis
        obs.obs_data_set_bool(data, "pre_analysis", calc.pre_analysis)
    end
    if enc_codec == "h264" and calc.ffmpeg_opts ~= "" then
        obs.obs_data_set_string(data, "ffmpeg_opts", calc.ffmpeg_opts)
    end

    obs.obs_encoder_update(encoder, data)
    obs.obs_data_release(data)
    log(string.format("Применено к энкодеру %s (кодек %s): %d kbps",
        tostring(id), enc_codec, calc.video))
    return true
end

function apply_button(props, property)
    local calc = compute_settings()
    log_summary(calc)

    local streaming = false
    local recording = false
    if obs.obs_frontend_streaming_active then streaming = obs.obs_frontend_streaming_active() end
    if obs.obs_frontend_recording_active then recording = obs.obs_frontend_recording_active() end
    if streaming or recording then
        log("ОШИБКА: стрим/запись активны. Остановите их, нажмите «Применить» ещё раз и стартуйте заново.")
        return true
    end

    -- Путь 1: энкодер текущего стримового выхода (если OBS его уже создал)
    local applied = 0
    local output = nil
    if obs.obs_frontend_get_streaming_output then
        output = obs.obs_frontend_get_streaming_output()
    end
    if output ~= nil then
        local enc = nil
        if obs.obs_output_get_video_encoder then
            enc = obs.obs_output_get_video_encoder(output, 0)
        end
        if enc ~= nil then
            if apply_to_encoder(enc, calc) then applied = applied + 1 end
            if obs.obs_encoder_release then obs.obs_encoder_release(enc) end
        end
        if obs.obs_output_release then obs.obs_output_release(output) end
    end

    -- Путь 2: все уже созданные в OBS энкодеры (покрывает запись и второй выход)
    if applied == 0 and obs.obs_enum_encoders then
        obs.obs_enum_encoders(function(encoder)
            if apply_to_encoder(encoder, calc) then applied = applied + 1 end
            return true
        end, nil)
    end

    if applied == 0 then
        log("AMD-энкодер в OBS пока не найден (возможно, вы ещё не выбирали его в Настройки -> Вывод).")
        log("Выберите в Настройки -> Вывод -> Advanced -> Streaming -> Video Encoder: AMD HW H.264/HEVC/AV1, затем нажмите «Применить» снова — или впишите значения из расчёта выше вручную.")
    else
        log(string.format("Готово: обновлено энкодеров: %d. Теперь можно стартовать стрим.", applied))
    end
    return true
end

-- ---------------------------------------------------------------------
-- OBS: описание, свойства, обновление настроек
-- ---------------------------------------------------------------------
function script_description()
    return [[<h2>AMD Warframe Optimizer</h2>
<p>Подбирает параметры AMD AMF энкодера (RX 5xx .. RX 9000) под GPU, площадку,
разрешение, аплоад и Warframe (резкие движения, частицы).</p>
<p>Порядок: 1) Настройки -&gt; Вывод -&gt; Advanced, энкодер AMD. 2) Здесь выбрать
поколение/площадку/разрешение. 3) Остановить стрим. 4) Кнопка «Применить».
5) Стартовать стрим. Подробности: docs/ в репозитории Configuration-for-obs.</p>]]
end

local function add_list(props, name, label, items, default_value)
    local p = obs.obs_properties_add_list(props, name, label,
        obs.OBS_COMBO_TYPE_LIST, obs.OBS_COMBO_FORMAT_STRING)
    for _, it in ipairs(items) do
        obs.obs_property_list_add_string(p, it[1], it[2])
    end
    obs.obs_property_set_modified_callback(p, function(props2, property, settings)
        -- просто перечитываем настройки при любом изменении выбора
        script_update(settings)
        return true
    end)
    return p
end

function script_properties()
    local props = obs.obs_properties_create()

    add_list(props, "gpu_gen", "Поколение GPU", {
        { "Polaris — RX 470/480/570/580/590", "polaris" },
        { "RDNA 1 — RX 5500/5600/5700 XT", "rdna1" },
        { "RDNA 2 — RX 6600/6700 XT/6800/6900 XT", "rdna2" },
        { "RDNA 3 — RX 7600/7800 XT/7900 XTX (есть AV1)", "rdna3" },
        { "RDNA 4 — RX 9060 XT/9070/9070 XT (есть AV1)", "rdna4" },
    })

    add_list(props, "platform", "Площадка (основная)", {
        { "Twitch (H.264, до 6000 kbps)", "twitch" },
        { "Kick (H.264, до 8000 kbps)", "kick" },
        { "YouTube (H.264/HEVC/AV1)", "youtube" },
        { "Мультистрим, общий энкодер (лимит самой строгой)", "multistream" },
    })

    add_list(props, "motion", "Движение в кадре / игра", {
        { "Warframe: буллет-джампы, частицы, вспышки", "warframe" },
        { "Быстрые игры: шутеры, гонки", "fast" },
        { "Спокойно: чат, медленные игры", "calm" },
    })

    add_list(props, "res", "Выходное разрешение @ FPS", {
        { "720p60 — часто чище в Warframe, чем 1080p60 на том же битрейте", "1280x720@60" },
        { "900p60", "1600x900@60" },
        { "1080p60", "1920x1080@60" },
        { "1080p30", "1920x1080@30" },
        { "720p30", "1280x720@30" },
        { "1440p60 (YouTube/AV1)", "2560x1440@60" },
    })

    add_list(props, "codec_req", "Кодек стрима", {
        { "Авто (лучший для площадки и GPU)", "auto" },
        { "H.264 (AVC) — везде", "h264" },
        { "HEVC (H.265) — только YouTube", "hevc" },
        { "AV1 — только YouTube, RX 7000+", "av1" },
    })

    obs.obs_properties_add_int_slider(props, "upload", "Аплоад, Мбит/с (замеренный)", 3, 100, 1)

    local info = obs.obs_properties_add_text(props, "info",
        "Скрипт НЕ меняет кодек энкодера в OBS и НЕ добавляет площадки. Мультистрим — см. docs/03-multistream.md в репозитории.",
        obs.OBS_TEXT_INFO)

    obs.obs_properties_add_button(props, "apply_btn", "Применить к AMD-энкодеру OBS", apply_button)

    return props
end

function script_update(settings)
    if settings == nil then return end
    local g = obs.obs_data_get_string(settings, "gpu_gen")
    if g ~= "" and g ~= nil then current.gpu_gen = g end
    local pl = obs.obs_data_get_string(settings, "platform")
    if pl ~= "" and pl ~= nil then current.platform = pl end
    local mo = obs.obs_data_get_string(settings, "motion")
    if mo ~= "" and mo ~= nil then current.motion = mo end
    local rs = obs.obs_data_get_string(settings, "res")
    if rs ~= "" and rs ~= nil then current.res = rs end
    local co = obs.obs_data_get_string(settings, "codec_req")
    if co ~= "" and co ~= nil then current.codec_req = co end
    local up = obs.obs_data_get_int(settings, "upload")
    if up ~= nil and up > 0 then current.upload = up end
end

function script_load(settings)
    script_update(settings)
    log("Скрипт загружен. Выберите поколение/площадку/разрешение и нажмите «Применить» при остановленном стриме.")
end

function script_save(settings)
    obs.obs_data_set_string(settings, "gpu_gen", current.gpu_gen)
    obs.obs_data_set_string(settings, "platform", current.platform)
    obs.obs_data_set_string(settings, "motion", current.motion)
    obs.obs_data_set_string(settings, "res", current.res)
    obs.obs_data_set_string(settings, "codec_req", current.codec_req)
    obs.obs_data_set_int(settings, "upload", current.upload)
end
