"""Conservative plain-text preparation and bounded local TTS segments.

No model calls, translation, summarization, or formula interpretation happens here.
The segmenter changes whitespace but keeps the normalized text in its original order.
"""
import re

# Keep the exact same direction for every independently generated passage.
# This is model conditioning, separate from the text being read aloud.
NEUTRAL_VOICE_STYLE = (
    "Speak in a calm, matter-of-fact instructional voice. "
    "Use an even conversational pitch, steady volume, natural pauses, and restrained emphasis. "
    "Keep the same delivery throughout."
)


def normalize_speech_text(text: str) -> str:
    """Remove presentation markup without paraphrasing scientific content.

    Math delimiters and simple formatting wrappers are removed. Unknown LaTeX
    commands remain literal: guessing their meaning would be less trustworthy.
    """
    if not isinstance(text, str):
        raise TypeError("Speech text must be a string.")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"^\s*```[^\n]*\n?", "", text, flags=re.MULTILINE)
    text = re.sub(r"!\[([^\]]*)\]\([^\n)]*\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^\n)]*\)", r"\1", text)
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s+", "", text)
    text = re.sub(r"(?m)^\s*[-*+]\s+", "", text)
    text = text.replace("**", "").replace("__", "").replace("`", "")
    # Remove paired math delimiters, not the content inside them.
    text = text.replace(r"\(", "").replace(r"\)", "")
    text = text.replace(r"\[", "").replace(r"\]", "")
    text = re.sub(r"\$\$([\s\S]*?)\$\$", r"\1", text)
    text = re.sub(r"\$([^$\n]+)\$", r"\1", text)
    # These wrappers affect presentation only; leave nested expressions intact.
    for _ in range(4):
        revised = re.sub(r"\\(?:text|textrm|mathrm|mathbf|mathit|ce)\{([^{}]*)\}", r"\1", text)
        if revised == text:
            break
        text = revised
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


_ABBREVIATIONS = {"mr.", "mrs.", "ms.", "dr.", "prof.", "vs.", "e.g.", "i.e.", "etc.", "fig.", "no."}
_CLOSERS = "\"'”’）)]}」』"


def _sentences(text: str) -> list[str]:
    """Split on sentence/paragraph boundaries without splitting decimals."""
    result = []
    start = 0
    index = 0
    while index < len(text):
        char = text[index]
        end = index + 1
        boundary = char in "!?。！？" or char == "\n"
        if char == ".":
            token = text[start:end].rsplit(None, 1)[-1].lower()
            decimal = index > 0 and end < len(text) and text[index - 1].isdigit() and text[end].isdigit()
            boundary = not decimal and token not in _ABBREVIATIONS
        if boundary:
            while end < len(text) and text[end] in _CLOSERS + ".!?。！？":
                end += 1
            if end == len(text) or text[end].isspace() or char in "。！？":
                part = text[start:end].strip()
                if part:
                    result.append(part)
                start = end
                index = end
                continue
        index += 1
    if text[start:].strip():
        result.append(text[start:].strip())
    return result


def _split_long(part: str, target_chars: int, max_chars: int) -> list[str]:
    chunks = []
    while len(part) > max_chars:
        # Prefer clause punctuation or a word boundary near the target size.
        window = part[:target_chars + 1]
        candidates = [match.end() for match in re.finditer(r"[,;:，；：、]\s*|\s+", window)]
        cut = next((position for position in reversed(candidates) if position >= target_chars // 2), target_chars)
        chunks.append(part[:cut].strip())
        part = part[cut:].strip()
    if part:
        chunks.append(part)
    return chunks


def segment_speech_text(text: str, target_chars: int = 240, max_chars: int = 320) -> list[str]:
    """Return nonempty ordered speech segments, each at most ``max_chars``.

    Defaults aim for 180–280 characters where sentence boundaries permit it.
    Long sentences split at nearby word/clause boundaries; an exceptionally
    long unbroken token (or Chinese prose without punctuation) is hard-split.
    Empty/markup-only input returns an empty list, never empty segments.
    """
    if not 40 <= target_chars <= max_chars <= 320:
        raise ValueError("Require 40 <= target_chars <= max_chars <= 320.")
    text = normalize_speech_text(text)
    if not text:
        return []
    preferred_max = min(max_chars, target_chars + 40)
    atoms = [chunk for sentence in _sentences(text) for chunk in _split_long(sentence, target_chars, preferred_max)]
    segments = []
    current = ""
    for atom in atoms:
        combined = f"{current} {atom}" if current else atom
        if current and len(combined) > preferred_max:
            segments.append(current)
            current = atom
        else:
            current = combined
    if current:
        segments.append(current)
    return segments


def speech_language_and_voice(text: str) -> tuple[str, str]:
    """Choose between the installed English/Chinese preset voices.

    This small script heuristic is not language identification or translation.
    English is the default; predominantly Han-script text uses Chinese/Vivian.
    """
    han = len(re.findall(r"[\u3400-\u4dbf\u4e00-\u9fff]", text))
    latin = len(re.findall(r"[A-Za-z]", text))
    return ("Chinese", "Vivian") if han > 0 and han >= latin else ("English", "Ryan")
