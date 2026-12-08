"""Text normalisation shared by AI task merging and plan approval.

Task titles written by the model (or the leader) can name the same work differently:
"피피티 제작" / "PPT 제작" / "ppt 만들기". canonical_title() maps such variants to one key
so they are recognised as the same work. Different work ("PPT 제작" / "PPT 발표") keeps
different keys.
"""
import re
import unicodedata

# Korean spellings of common acronyms / loanwords -> one canonical token.
# Applied to lower-cased text with all whitespace removed.
_TERMS = [
    (r"피피티|파워포인트|프레젠테이션|프리젠테이션|발표자료|ppt", "ppt"),
    (r"디비|데이터베이스|database|db", "db"),
    (r"유아이|ui", "ui"),
    (r"유엑스|ux", "ux"),
    (r"에이피아이|api", "api"),
    (r"피디에프|pdf", "pdf"),
    (r"엑셀|excel", "excel"),
    (r"레포트|리포트|report|보고서", "보고서"),
    (r"프론트엔드|프런트엔드|프론트|frontend|front", "프론트"),
    (r"백엔드|back-?end|backend", "백엔드"),
    (r"와이어프레임|wireframe", "와이어프레임"),
]
# Verbs that only say "make it": all mean the same in a task title.
_MAKE = r"(만들어오기|만들어 오기|만들기|제작하기|작성하기|작성|제작|만들어|만듦)"


def canonical_title(title: str | None) -> str:
    text = unicodedata.normalize("NFC", title or "").lower()
    text = re.sub(r"\s+", "", text)
    for pattern, token in _TERMS:
        text = re.sub(pattern, token, text)
    text = re.sub(_MAKE, "제작", text)
    text = re.sub(r"(제작)+", "제작", text)
    text = re.sub(r"하기$", "", text)
    return re.sub(r"[^\w+#]|_", "", text)   # keep + and # ("C++ 구현" ≠ "C# 구현"), as in v5


def norm_name(name: str | None) -> str:
    """Display form of a person name: NFC, trimmed, single spaces."""
    return " ".join(unicodedata.normalize("NFC", name or "").split())


def name_key(name: str | None) -> str:
    """Comparison key for person names (KakaoTalk names, assignees)."""
    return norm_name(name).casefold()


# Display form of a task title: the same work always gets the same spelling.
_DISPLAY = [
    (r"피피티|파워\s?포인트", "PPT"),
    (r"디비(?=\s|$|설계|구축|구현|작업)", "DB"),
    (r"유아이", "UI"),
    (r"유엑스", "UX"),
    (r"에이피아이", "API"),
    (r"피디에프", "PDF"),
    (r"(?<![A-Za-z])(ppt|db|ui|ux|api|pdf)(?![A-Za-z])", lambda m: m.group(1).upper()),
    (r"PPT\s?(작성하기|작성|만들어\s?오기|만들기|제작하기)", "PPT 제작"),
    (r"(만들어\s?오기|만들기|제작하기|만듦)$", "제작"),
]


def display_title(title: str | None) -> str:
    text = " ".join(unicodedata.normalize("NFC", title or "").split())
    for pattern, repl in _DISPLAY:
        text = re.sub(pattern, repl, text, flags=re.IGNORECASE)
    text = re.sub(r"([A-Z]{2,})(제작|발표|작성|설계|구현)", r"\1 \2", text)   # "PPT제작" -> "PPT 제작"
    return text.strip(" .,!~")
