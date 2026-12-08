"""KakaoTalk TXT -> evidence-preserving messages.

Supported: Android bracket style and comma style, Korean date headers,
multiline messages, UTF-8/CP949 (decoder in main.py).
This is deliberately conservative: unknown lines are not invented as messages.
"""
import re
from datetime import datetime

KOREAN_DATE = r"\d{4}년\s*\d{1,2}월\s*\d{1,2}일"
ISO_DATE = r"\d{4}[-./]\s*\d{1,2}[-./]\s*\d{1,2}\.?(?!\d)"
DATE_ANY = rf"(?:{KOREAN_DATE}|{ISO_DATE})"
HEADER_RE = re.compile(rf"^-{{2,}}\s*(?P<date>{DATE_ANY})(?:\s*[월화수목금토일]요일)?\s*-{{2,}}$")
DATE_LINE_RE = re.compile(rf"^(?P<date>{DATE_ANY})(?:\s*[월화수목금토일]요일)?$")
BRACKET_RE = re.compile(r"^\[(?P<speaker>[^\]]{1,80})\]\s*\[(?P<ampm>오전|오후)\s*(?P<clock>\d{1,2}:\d{2})\]\s*(?P<content>.*)$")
COMMA_RE = re.compile(
    rf"^(?P<date>{DATE_ANY})\s+(?P<ampm>오전|오후)\s*(?P<clock>\d{{1,2}}:\d{{2}}),\s*(?P<speaker>.+?)\s*:\s*(?P<content>.*)$"
)
ISO_COMMA_RE = re.compile(
    r"^(?P<date>\d{4}-\d{1,2}-\d{1,2})\s+(?P<clock>\d{1,2}:\d{2}(?::\d{2})?),\s*(?P<speaker>.+?)\s*:\s*(?P<content>.*)$"
)
EXPORT_META = ("카카오톡 대화", "저장한 날짜", "내보낸 날짜", "님과 카카오톡 대화")
ROOM_RE = re.compile(r"^(.+?)\s*(?:님과)?\s*카카오톡 대화\s*$")
# KakaoTalk system events (join / leave / invite / kick). They are not messages; without this they
# were glued onto the previous message's text. PC: the whole line. Mobile: "<date> <time>, <event>".
SYSTEM_TEXT = r".+?님(?:이 들어왔습니다|이 나갔습니다|을 초대했습니다|을 내보냈습니다)\.?"
SYSTEM_RE = re.compile(rf"^{SYSTEM_TEXT}$")
SYSTEM_COMMA_RE = re.compile(
    rf"^(?:{DATE_ANY})\s+(?:오전|오후)?\s*\d{{1,2}}:\d{{2}}(?::\d{{2}})?,\s*{SYSTEM_TEXT}$"
)


def _iso_date(value: str):
    nums = re.findall(r"\d+", value)
    if len(nums) != 3:
        return None
    try:
        return datetime(int(nums[0]), int(nums[1]), int(nums[2])).date().isoformat()
    except ValueError:
        return None


def _iso_time(date: str | None, ampm: str | None, clock: str) -> str | None:
    if not date:
        return None
    try:
        parts = clock.split(":")
        hh, mm = int(parts[0]), int(parts[1])
        ss = int(parts[2]) if len(parts) == 3 else 0
        if ampm:
            if not 1 <= hh <= 12:
                return None
            hh = hh % 12 + (12 if ampm == "오후" else 0)
        return datetime.fromisoformat(f"{date}T{hh:02}:{mm:02}:{ss:02}").isoformat()
    except (ValueError, IndexError):
        return None


def _is_message_line(line: str) -> bool:
    return bool(BRACKET_RE.match(line) or COMMA_RE.match(line) or ISO_COMMA_RE.match(line))


def _starts_day(date_text: str, lines: list[str], number: int) -> bool:
    """A bare date line is a day header only if the next non-blank line is a message line of that day
    (mobile message lines carry their own date). Otherwise it is text inside the previous message."""
    day = _iso_date(date_text)
    for nxt in lines[number:]:            # `number` is 1-based, so this starts at the following line
        s = nxt.strip().strip("﻿")
        if not s:
            continue
        m = COMMA_RE.match(s) or ISO_COMMA_RE.match(s) or SYSTEM_COMMA_RE.match(s)
        if m:
            nums = re.match(rf"^({DATE_ANY})", s)
            return bool(nums) and _iso_date(nums.group(1)) == day
        return bool(BRACKET_RE.match(s))
    return False


def parse_chat(text: str) -> dict:
    messages: list[dict] = []
    ignored: list[dict] = []
    system: list[dict] = []
    room = None
    current_date = None
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    # PC exports mark days with "---- date ----" lines; there a bare date line is message text.
    dashed_headers = any(HEADER_RE.match(l.strip().strip("\ufeff")) for l in lines)
    for number, raw in enumerate(lines, 1):
        line = raw.strip("\ufeff")
        stripped = line.strip()
        if not stripped:
            # Blank lines inside a message are not important evidence; skip them.
            continue
        header = HEADER_RE.match(stripped)
        if not header and not (messages and dashed_headers):
            # Bare date line = day header (mobile exports), except inside a message of a PC export.
            header = DATE_LINE_RE.match(stripped)
            if header and messages and not _starts_day(header.group("date"), lines, number):
                header = None   # e.g. "2026년 11월 12일 목요일" written inside a mobile message
        if header:
            current_date = _iso_date(header.group("date"))
            continue
        if not messages and not _is_message_line(line) and any(x in stripped for x in EXPORT_META):
            title = ROOM_RE.match(stripped)
            if title and room is None:
                room = title.group(1).strip()[:100] or None   # "<room> \ub2d8\uacfc \uce74\uce74\uc624\ud1a1 \ub300\ud654" (default project name)
            continue   # export title / "\uc800\uc7a5\ud55c \ub0a0\uc9dc" lines (a first message using these words is kept)
        if SYSTEM_RE.match(stripped) or (SYSTEM_COMMA_RE.match(stripped) and not _is_message_line(line)):
            system.append({"line_number": number, "text": stripped[:120]})
            continue
        match = BRACKET_RE.match(line)
        date, ampm, clock = current_date, None, None
        if match:
            ampm, clock = match.group("ampm"), match.group("clock")
        else:
            match = COMMA_RE.match(line)
            if match:
                date = _iso_date(match.group("date"))
                current_date = date
                ampm, clock = match.group("ampm"), match.group("clock")
            else:
                match = ISO_COMMA_RE.match(line)
                if match:
                    date = _iso_date(match.group("date"))
                    current_date = date
                    clock = match.group("clock")
        if match:
            content = match.group("content")
            messages.append({
                "id": f"m{len(messages)+1:04}",
                "speaker": match.group("speaker").strip(),
                "content": content,
                "timestamp": _iso_time(date, ampm, clock),
                "raw_time": f"{ampm} {clock}" if ampm else clock,
                "line_number": number,
            })
        elif messages:
            # Keep non-message lines as part of the previous message, preserving
            # original wording instead of silently discarding evidence.
            messages[-1]["content"] += "\n" + line
        else:
            ignored.append({"line_number": number, "text": line[:120]})
    speakers = sorted({m["speaker"] for m in messages})
    return {"messages": messages, "speakers": speakers, "message_count": len(messages), "ignored_lines": ignored,
            "system_lines": system, "room": room}
