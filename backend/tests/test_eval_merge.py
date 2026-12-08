"""Regression tests for long-chat merge bugs found by the eval harness (eval/sim_pipeline.py).

A long chat is analyzed in 60-message segments and merged by ai.merge_tasks. The deadline-less
later segment, agreed change and joined-summary tests fail on the original v8 ai.py; the others
pin behavior that must not change. No database, network or AI is used.
"""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ai import TaskCandidate, merge_tasks  # noqa: E402


def task(title, assignee="민수", due=None, ev=("m0001",), review=False, note=None, summary=""):
    return TaskCandidate(title=title, assignee_name=assignee, due_date=due, deliverable=None,
                         evidence_summary=summary, evidence_ids=list(ev), needs_review=review,
                         review_question=None, change_note=note)


class EvalMergeRegressionTests(unittest.TestCase):
    def test_later_segment_without_deadline_does_not_flag_complete_task(self):
        """Segment 1: assignment with deadline. Segment 2 only has a progress message, so the model
        (following the rules) returns the task with due_date null and needs_review true."""
        merged = merge_tasks([task("PPT 제작", due="2026-11-05", ev=["m0001"]),
                              task("PPT 제작", due=None, ev=["m0070"], review=True)])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0].due_date, "2026-11-05")
        self.assertFalse(merged[0].needs_review)
        self.assertIsNone(merged[0].review_question)

    def test_agreed_deadline_change_in_later_segment_wins(self):
        later = task("PPT 제작", due="2026-11-08", ev=["m0070", "m0071"],
                     note="마감일 2026-11-05 → 2026-11-08 변경 (합의됨)")
        merged = merge_tasks([task("PPT 제작", due="2026-11-05", ev=["m0001"]), later])
        self.assertEqual(merged[0].due_date, "2026-11-08")
        self.assertFalse(merged[0].needs_review)

    def test_unagreed_change_in_later_segment_keeps_old_deadline_and_flags(self):
        later = task("PPT 제작", due=None, ev=["m0070", "m0071"], review=True,
                     note="마감일 2026-11-05 → 2026-11-08 변경 제안 (미확정)")
        merged = merge_tasks([task("PPT 제작", due="2026-11-05", ev=["m0001"]), later])
        self.assertEqual(merged[0].due_date, "2026-11-05")
        self.assertTrue(merged[0].needs_review)
        self.assertIn("합의 여부", merged[0].review_question)

    def test_model_flag_without_field_reason_is_kept(self):
        """e.g. the model saw contradicting messages: still asks to check the source."""
        merged = merge_tasks([task("PPT 제작", due="2026-11-05", ev=["m0001"], review=True)])
        self.assertTrue(merged[0].needs_review)

    def test_different_segment_summaries_are_joined_not_flagged(self):
        """Every segment writes its own evidence_summary, so a task seen in two segments always has
        two different summaries. That alone must not send a complete task to review."""
        merged = merge_tasks([task("PPT 제작", due="2026-11-05", ev=["m0001"], summary="민수가 PPT를 맡음"),
                              task("PPT 제작", due="2026-11-05", ev=["m0070"], summary="PPT 초안 공유")])
        self.assertEqual(len(merged), 1)
        self.assertFalse(merged[0].needs_review)
        self.assertEqual(merged[0].evidence_summary, "민수가 PPT를 맡음 / PPT 초안 공유")

    def test_joined_summary_stays_within_field_limit(self):
        merged = merge_tasks([task("PPT 제작", due="2026-11-05", summary="가" * 400),
                              task("PPT 제작", due="2026-11-05", ev=["m0070"], summary="나" * 400)])
        self.assertLessEqual(len(merged[0].evidence_summary), 500)

    def test_same_summary_is_not_repeated(self):
        merged = merge_tasks([task("PPT 제작", due="2026-11-05", summary="PPT 담당"),
                              task("PPT 제작", due="2026-11-05", ev=["m0070"], summary="PPT 담당")])
        self.assertEqual(merged[0].evidence_summary, "PPT 담당")


if __name__ == "__main__":
    unittest.main()
