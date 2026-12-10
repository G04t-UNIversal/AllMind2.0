import re
import unittest

from speech_text import NEUTRAL_VOICE_STYLE, normalize_speech_text, segment_speech_text, speech_language_and_voice


class SpeechTextTests(unittest.TestCase):
    def test_neutral_style_is_separate_from_spoken_words(self):
        self.assertIn("steady volume", NEUTRAL_VOICE_STYLE)
        self.assertIn("restrained emphasis", NEUTRAL_VOICE_STYLE)
        self.assertEqual(segment_speech_text("An amide contains nitrogen."), ["An amide contains nitrogen."])
    def test_normalization_preserves_scientific_content(self):
        source = r"### **Amides**" + "\n" + r"An amide has \(\ce{C(=O)-N}\). Its mass is $12.5$ g."
        self.assertEqual(normalize_speech_text(source), "Amides\nAn amide has C(=O)-N. Its mass is 12.5 g.")

    def test_unknown_math_is_not_interpreted(self):
        self.assertEqual(normalize_speech_text(r"\(\frac{a}{b} + \unknown{x}\)"), r"\frac{a}{b} + \unknown{x}")

    def test_links_and_code_keep_labels_and_content(self):
        self.assertEqual(normalize_speech_text("[Bond](https://example.org) and `C=O`.\n```text\nNH2\n```"), "Bond and C=O.\nNH2")

    def test_empty_input_never_emits_empty_segments(self):
        for source in ["", " \n\t ", "**", "```\n```"]:
            self.assertEqual(segment_speech_text(source), [])

    def test_sentence_order_and_all_punctuation_are_preserved(self):
        source = "Dr. Smith measured 12.5 grams. It was stable! Why? Compare e.g. an amide. " * 20
        segments = segment_speech_text(source)
        self.assertGreater(len(segments), 1)
        self.assertTrue(all(0 < len(part) <= 320 for part in segments))
        self.assertEqual(" ".join(segments), normalize_speech_text(source))
        self.assertTrue(all(not part.endswith("Dr.") for part in segments))

    def test_long_sentence_splits_at_word_boundaries(self):
        source = " ".join(f"word{index}" for index in range(300)) + "."
        segments = segment_speech_text(source)
        self.assertEqual(" ".join(segments), source)
        self.assertTrue(all(0 < len(part) <= 280 for part in segments))
        self.assertTrue(all(re.fullmatch(r"(?:word\d+ ?)+\.?", part) for part in segments))

    def test_extremely_long_token_has_no_data_loss(self):
        source = "X" * 1000
        segments = segment_speech_text(source)
        self.assertTrue(all(0 < len(part) <= 320 for part in segments))
        self.assertEqual("".join(segments), source)

    def test_chinese_punctuation_and_unbroken_text_are_preserved(self):
        source = "酰胺含有与氮直接相连的羰基。氮的孤对电子能够参与共振，因此影响其性质！" * 20
        segments = segment_speech_text(source)
        self.assertEqual("".join(segments).replace(" ", ""), source)
        self.assertTrue(all(0 < len(part) <= 320 for part in segments))
        unbroken = "这是没有标点符号的连续中文文本" * 80
        self.assertEqual("".join(segment_speech_text(unbroken)), unbroken)

    def test_short_answers_remain_one_segment(self):
        self.assertEqual(segment_speech_text("Hello. Let us explore this."), ["Hello. Let us explore this."])

    def test_language_voice_selection_is_explicit_and_small(self):
        self.assertEqual(speech_language_and_voice("An amide has a carbonyl group."), ("English", "Ryan"))
        self.assertEqual(speech_language_and_voice("酰胺含有与氮直接相连的羰基。"), ("Chinese", "Vivian"))
        self.assertEqual(speech_language_and_voice(""), ("English", "Ryan"))

    def test_custom_bounds_and_invalid_configuration(self):
        self.assertTrue(all(len(part) <= 80 for part in segment_speech_text("A long sentence " * 30, 60, 80)))
        for target, maximum in [(0, 320), (300, 200), (240, 321)]:
            with self.assertRaises(ValueError):
                segment_speech_text("Hello", target, maximum)


if __name__ == "__main__":
    unittest.main()
