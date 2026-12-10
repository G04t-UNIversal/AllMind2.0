"""Test the voice protocol/conditioning without loading a GPU or real model."""
import io
import json
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

from speech_text import NEUTRAL_VOICE_STYLE, segment_speech_text
from worker import run


class WorkerStyleTests(unittest.TestCase):
    def generate_request(self, text):
        calls = []

        def generate(**kwargs):
            calls.append(kwargs)
            yield SimpleNamespace(audio=np.ones(2400, dtype=np.float32) * 0.1, sample_rate=24000)

        fake_model = SimpleNamespace(generate=generate)
        manage = ModuleType("manage")
        manage.model_path = lambda role: role
        utils = ModuleType("mlx_audio.tts.utils")
        utils.load_model = lambda path: fake_model
        core = ModuleType("mlx.core")
        core.random = SimpleNamespace(seed=lambda value: None)
        mlx = ModuleType("mlx")
        mlx.core = core
        output = io.StringIO()
        request = json.dumps({"id": "sample", "action": "speak", "text": text}) + "\n"
        with patch.dict(sys.modules, {"manage": manage, "mlx": mlx, "mlx.core": core, "mlx_audio.tts.utils": utils}):
            with patch.object(sys, "stdin", io.StringIO(request)), patch.object(sys, "__stdout__", output):
                run()
        return calls, [json.loads(line) for line in output.getvalue().splitlines()]

    def test_every_passage_gets_identical_style_and_working_generation_settings(self):
        text = "An amide contains a carbonyl bonded directly to nitrogen. " * 10
        calls, events = self.generate_request(text)
        self.assertGreater(len(calls), 1)
        self.assertEqual([call["text"] for call in calls], segment_speech_text(text, 180, 280))
        for call in calls:
            self.assertEqual(call["instruct"], NEUTRAL_VOICE_STYLE)
            self.assertEqual(call["voice"], "Ryan")
            self.assertEqual(call["lang_code"], "English")
            self.assertEqual(call["temperature"], 0.7)
            self.assertTrue(call["stream"])
            self.assertLessEqual(call["max_tokens"], 700)
        self.assertEqual(events[-1], {"id": "sample", "kind": "done"})
        self.assertEqual(sum(event["kind"] == "done" for event in events), 1)

    def test_chinese_uses_the_same_neutral_style_without_switching_its_voice(self):
        calls, events = self.generate_request("酰胺含有与氮直接相连的羰基。")
        self.assertEqual(calls[0]["instruct"], NEUTRAL_VOICE_STYLE)
        self.assertEqual(calls[0]["voice"], "Vivian")
        self.assertEqual(calls[0]["lang_code"], "Chinese")
        self.assertEqual(events[-1]["kind"], "done")


if __name__ == "__main__":
    unittest.main()
