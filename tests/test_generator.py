# -*- coding: utf-8 -*-
"""Тесты генератора AMD OBS-профилей. Запуск: python -m unittest discover -s tests -v"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "generator"))
import generate as gen  # noqa: E402


class TestGpuResolution(unittest.TestCase):
    def test_aliases(self):
        self.assertEqual(gen.resolve_gpu("RX 580").key, "polaris")
        self.assertEqual(gen.resolve_gpu("rx5700xt").key, "rdna1")
        self.assertEqual(gen.resolve_gpu("6700 XT").key, "rdna2")
        self.assertEqual(gen.resolve_gpu("rx7800xt").key, "rdna3")
        self.assertEqual(gen.resolve_gpu("RX 9070 XT").key, "rdna4")
        self.assertEqual(gen.resolve_gpu("rdna3").key, "rdna3")

    def test_unknown_gpu_fails(self):
        with self.assertRaises(SystemExit):
            gen.resolve_gpu("gtx1660")


class TestRecommend(unittest.TestCase):
    def rec(self, **kw):
        base = dict(gpu=gen.resolve_gpu("rx6700xt"), platform_key="twitch",
                    motion="warframe", resolution="1080p60", upload_mbps=25)
        base.update(kw)
        return gen.recommend(**base)

    def test_twitch_cap_and_bframes(self):
        r = self.rec()
        self.assertEqual(r.video_kbps, 6000)
        self.assertEqual(r.codec, "h264")
        self.assertEqual(r.encoder_id, "h264_texture_amf")
        self.assertEqual(r.bf, 2)
        self.assertTrue(r.pre_analysis)
        self.assertIn("HighMotionQualityBoostEnable=true", r.ffmpeg_opts)
        self.assertEqual(r.keyint_sec, 2)
        self.assertEqual(r.rate_control, "CBR")

    def test_polaris_no_bframes(self):
        r = self.rec(gpu=gen.resolve_gpu("rx580"), resolution="720p60")
        self.assertEqual(r.bf, 0)
        self.assertFalse(r.pre_analysis)
        self.assertEqual(r.preset, "balanced")

    def test_rdna1_no_bframes(self):
        r = self.rec(gpu=gen.resolve_gpu("rx5700xt"))
        self.assertEqual(r.bf, 0)
        self.assertEqual(r.codec, "h264")

    def test_av1_only_rdna3_plus_youtube(self):
        r = self.rec(gpu=gen.resolve_gpu("rx9070xt"), platform_key="youtube", resolution="1440p60", upload_mbps=60)
        self.assertEqual(r.codec, "av1")
        self.assertEqual(r.encoder_id, "av1_texture_amf")
        self.assertEqual(r.profile, "main")
        # AV1 принудительно нельзя на Twitch
        r2 = self.rec(gpu=gen.resolve_gpu("rx9070xt"), codec_req="av1")
        self.assertEqual(r2.codec, "h264")

    def test_av1_unavailable_on_rdna2_raises(self):
        with self.assertRaises(SystemExit):
            self.rec(codec_req="av1", gpu=gen.resolve_gpu("rx6700xt"))

    def test_upload_clamp(self):
        r = self.rec(upload_mbps=10, resolution="720p60")  # 10*750-160=7340 > 6000, без обрезки
        self.assertEqual(r.video_kbps, 6000)
        r = self.rec(upload_mbps=6, platform_key="youtube", resolution="1080p60", codec_req="h264")
        self.assertEqual(r.video_kbps, int(6 * 1000 * 0.75) - 160)

    def test_bits_per_pixel(self):
        r720 = self.rec(resolution="720p60")
        r1080 = self.rec(resolution="1080p60")
        self.assertGreater(r720.bits_per_pixel, r1080.bits_per_pixel * 2)

    def test_multistream_upload_math(self):
        r = self.rec(platform_key="multistream", multistream_targets=["twitch", "kick", "youtube"])
        self.assertEqual(r.video_kbps, 6000)
        self.assertAlmostEqual(r.upload_needed_mbps, (6000 + 160) * 3 / 0.75 / 1000, places=1)


class TestProfileWriting(unittest.TestCase):
    def test_written_profile_is_valid(self):
        rec = gen.recommend(gpu=gen.resolve_gpu("rx6700xt"), platform_key="twitch",
                            motion="warframe", resolution="720p60", upload_mbps=25)
        with tempfile.TemporaryDirectory() as td:
            folder = gen.write_profile(rec, Path(td))
            self.assertTrue((folder / "basic.ini").exists())
            # BOM как у настоящего OBS
            raw = (folder / "basic.ini").read_bytes()
            self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
            ini = raw.decode("utf-8-sig")
            self.assertIn("Encoder=h264_texture_amf", ini)
            self.assertIn("ApplyServiceSettings=false", ini)
            self.assertIn("ScaleType=lanczos", ini)

            stream = json.loads((folder / "streamEncoder.json").read_text(encoding="utf-8"))
            self.assertEqual(stream["bitrate"], 6000)
            self.assertEqual(stream["rate_control"], "CBR")
            self.assertEqual(stream["bf"], 2)
            self.assertTrue(stream["pre_analysis"])

            record = json.loads((folder / "recordEncoder.json").read_text(encoding="utf-8"))
            self.assertEqual(record["rate_control"], "CQP")

            service = json.loads((folder / "service.json").read_text(encoding="utf-8"))
            self.assertEqual(service["settings"]["key"], "")  # ключ никогда не пишем в репозиторий

            sheet = (folder / "НАСТРОЙКИ.txt").read_text(encoding="utf-8")
            self.assertIn("6000 kbps", sheet)

    def test_no_overwrite_without_force(self):
        rec = gen.recommend(gpu=gen.resolve_gpu("rx580"), platform_key="twitch",
                            motion="warframe", resolution="720p60", upload_mbps=None)
        with tempfile.TemporaryDirectory() as td:
            gen.write_profile(rec, Path(td))
            with self.assertRaises(SystemExit):
                gen.write_profile(rec, Path(td))


if __name__ == "__main__":
    unittest.main()
