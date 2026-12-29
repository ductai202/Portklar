"""Deterministic PII and entity anonymization utilities."""

from __future__ import annotations

import re

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(
    r"(?:\+84[\s.-]?(?:\d[\s.-]?){7,9}\d\b|\b0(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9\d)\d{7}(?!-\d{3})\b|\b0\d{2,3}[\s.-]\d{3}[\s.-]\d{3,4}\b)"
)
_MST_RE = re.compile(r"(?<!\+)\b\d{10}(?:-\d{3}|\d{0,3})\b")


def _next_placeholder(prefix: str, used_values: set[str]) -> str:
    """Return the next deterministic placeholder like PREFIX_01 not yet in used_values."""
    idx = 1
    while True:
        candidate = f"{prefix}_{idx:02d}"
        if candidate not in used_values:
            return candidate
        idx += 1


def _replace_pattern(
    text: str,
    pattern: re.Pattern[str],
    prefix: str,
    mapping: dict[str, str],
    used_values: set[str],
) -> str:
    """Replace regex matches using existing mapping entries or new deterministic placeholders."""

    def _sub(match: re.Match[str]) -> str:
        raw_val = match.group(0)
        if raw_val not in mapping:
            placeholder = _next_placeholder(prefix, used_values)
            mapping[raw_val] = placeholder
            used_values.add(placeholder)
        return mapping[raw_val]

    return pattern.sub(_sub, text)


def anonymize_text(
    text: str, mapping: dict[str, str] | None = None
) -> tuple[str, dict[str, str]]:
    """Redact Vietnamese MST tax codes, mapped entities, emails, and phones deterministically.

    Returns ``(redacted_text, updated_mapping)`` without mutating the caller's dict.
    """
    updated: dict[str, str] = dict(mapping) if mapping else {}
    used_values: set[str] = set(updated.values())
    result = text

    # Replace explicit entity/company names longest-first, skipping regex-managed tokens
    # so boundary-aware regex passes handle base vs branch MSTs, phones, and emails cleanly.
    for original in sorted(updated.keys(), key=len, reverse=True):
        if not original:
            continue
        if (
            _EMAIL_RE.fullmatch(original)
            or _PHONE_RE.fullmatch(original)
            or _MST_RE.fullmatch(original)
        ):
            continue
        placeholder = updated[original]
        if original in result:
            result = result.replace(original, placeholder)

    result = _replace_pattern(result, _EMAIL_RE, "EMAIL", updated, used_values)
    result = _replace_pattern(result, _PHONE_RE, "PHONE", updated, used_values)
    result = _replace_pattern(result, _MST_RE, "MST", updated, used_values)

    return result, updated
