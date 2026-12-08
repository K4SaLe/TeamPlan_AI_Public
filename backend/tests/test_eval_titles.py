"""Task-title matching regressions (canonical_title / ai.same_title). No database, network or AI."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from textnorm import canonical_title  # noqa: E402
from ai import same_title  # noqa: E402


class TitleMatchingTests(unittest.TestCase):
    def test_plus_and_hash_keep_languages_apart(self):
        """v8 changed the last regex to [\\W_]+, which made "C++ 구현" == "C# 구현" == "C 구현"."""
        self.assertNotEqual(canonical_title("C++ 구현"), canonical_title("C# 구현"))
        self.assertNotEqual(canonical_title("C++ 구현"), canonical_title("C 구현"))
        self.assertFalse(same_title("C++ 구현", "C# 구현"))
        # found by eval/e2e_v8.py: a longer shared part pushed the similarity over 0.75
        self.assertFalse(same_title("C++ 코드 리뷰", "C# 코드 리뷰"))
        self.assertFalse(same_title("DB 설계 검토", "UI 설계 검토"))

    def test_same_action_on_different_topics_is_different_work(self):
        """Real holdout chat (eval hw07): "서론 작성" and "결론 작성" scored exactly 0.75 and were
        flagged as "같은 업무인지 확인" in 5 of 5 runs."""
        self.assertFalse(same_title("서론 작성", "결론 작성"))
        self.assertFalse(same_title("1차 보고서 작성", "2차 보고서 작성"))
        self.assertFalse(same_title("DB 설계", "DB 구현"))

    def test_spelling_variants_still_match(self):
        for a, b in [("회의록", "회의록 작성"), ("PPT", "PPT 제작"), ("발표자료 제작", "PPT 제작"),
                     ("설문지 제작", "설문 제작"), ("화면 디자인", "화면 디자인 시안"), ("피피티 만들기", "PPT 제작"),
                     ("API 개발", "REST API 개발"), ("PPT 최종본 제작", "PPT 제작")]:
            self.assertTrue(same_title(a, b), (a, b))


if __name__ == "__main__":
    unittest.main()
