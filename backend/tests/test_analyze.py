"""Chunked analysis tests. The Gemini HTTP call is replaced, so no key/network is needed."""
import asyncio
import json
import sys
from pathlib import Path

from unittest.mock import patch
from support import LocalCase

sys.path.insert(0, str(Path(__file__).parents[1]))
import ai
from ai import AnalysisError, Message, analyze, make_chunks, merge_tasks, TaskCandidate


def msgs(n, content="안녕"):
    return [Message(id=f"m{i+1:04}", speaker=f"사람{i%3}", content=content) for i in range(n)]


def task(title, assignee="민수", due=None, ev=("m0001",), review=False):
    return TaskCandidate(title=title, assignee_name=assignee, due_date=due, deliverable=None,
                         evidence_ids=list(ev), needs_review=review, review_question=None, change_note=None)


def fake_gemini(core_label="WORK", tasks=None, drop=(), extra=()):
    async def fake(context, core):
        cls = [{"message_id": m.id, "label": core_label} for m in core if m.id not in drop]
        cls += [{"message_id": i, "label": "CHAT"} for i in extra]
        return json.dumps({"classifications": cls, "tasks": tasks or [], "notes": []})
    return fake


class AnalysisTests(LocalCase):
    def test_chunks_cover_every_message_once_with_context(self):
        self.enterContext(patch.object(ai, "CHUNK_MESSAGES", 10))
        self.enterContext(patch.object(ai, "CHUNK_OVERLAP", 3))
        chunks = make_chunks(msgs(25))
        assert [len(c) for _, c in chunks] == [10, 10, 5]
        assert [m.id for _, c in chunks for m in c] == [m.id for m in msgs(25)]
        assert chunks[0][0] == [] and [m.id for m in chunks[1][0]] == ["m0008", "m0009", "m0010"]


    def test_chunks_respect_char_budget(self):
        self.enterContext(patch.object(ai, "CHUNK_MESSAGES", 100))
        self.enterContext(patch.object(ai, "CHUNK_MAX_CHARS", 1000))
        chunks = make_chunks(msgs(10, "가" * 400))
        assert all(len(c) <= 2 for _, c in chunks) and sum(len(c) for _, c in chunks) == 10


    def test_long_chat_is_split_and_progress_reported(self):
        self.enterContext(patch.object(ai, "CHUNK_MESSAGES", 20))
        self.enterContext(patch.object(ai, "_generate_gemini_json", fake_gemini()))
        seen = []
        result = asyncio.run(analyze(msgs(100), on_progress=lambda d, t: seen.append((d, t))))
        assert len(result.classifications) == 100
        assert seen[0] == (0, 5) and seen[-1] == (5, 5)
        assert "5개 구간" in result.notes[0]


    def test_missing_and_unknown_ids_are_repaired_not_fatal(self):
        self.enterContext(patch.object(ai, "_generate_gemini_json", fake_gemini(drop={"m0002"}, extra=["m9999"])))
        result = asyncio.run(analyze(msgs(10)))
        labels = {c.message_id: c.label for c in result.classifications}
        assert len(labels) == 10 and labels["m0002"] == "REVIEW" and "m9999" not in labels


    def test_task_with_invalid_evidence_dropped_and_bad_date_flagged(self):
        base = {"assignee_name": None, "deliverable": None, "needs_review": False,
                "review_question": None, "change_note": None}
        tasks = [{**base, "title": "A", "due_date": "내일", "evidence_ids": ["m0001", "zzz"]},
                 {**base, "title": "B", "due_date": None, "evidence_ids": ["zzz"]}]
        self.enterContext(patch.object(ai, "_generate_gemini_json", fake_gemini(tasks=tasks)))
        result = asyncio.run(analyze(msgs(3)))
        assert [t.title for t in result.tasks] == ["A"]
        assert result.tasks[0].evidence_ids == ["m0001"] and result.tasks[0].due_date is None
        assert result.tasks[0].needs_review


    def test_merge_same_task_and_flag_conflicting_deadline(self):
        merged = merge_tasks([task("DB 설계", due="2026-11-05", ev=["m0001"]),
                              task("DB  설계!", due="2026-11-07", ev=["m0070"]),
                              task("화면 디자인", ev=["m0002"])])
        assert len(merged) == 2
        db = merged[0]
        assert db.evidence_ids == ["m0001", "m0070"] and db.due_date == "2026-11-05"
        assert db.needs_review and "2026-11-07" in db.change_note


    def test_failed_chunk_becomes_review_and_others_survive(self):
        self.enterContext(patch.object(ai, "CHUNK_MESSAGES", 10))
        self.enterContext(patch.object(ai, "MAX_ATTEMPTS", 2))

        async def no_sleep(_): pass
        self.enterContext(patch.object(ai.asyncio, "sleep", no_sleep))
        good = fake_gemini()

        async def flaky(context, core):
            if core[0].id == "m0011":
                raise AnalysisError("timeout", retryable=True)
            return await good(context, core)
        self.enterContext(patch.object(ai, "_generate_gemini_json", flaky))
        result = asyncio.run(analyze(msgs(30)))
        labels = {c.message_id: c.label for c in result.classifications}
        assert len(labels) == 30
        assert all(labels[f"m{i:04}"] == "REVIEW" for i in range(11, 21))
        assert labels["m0001"] == "WORK" and any("m0011~m0020" in n for n in result.notes)


    def test_retry_then_success(self):
        calls = {"n": 0}
        good = fake_gemini()

        async def no_sleep(_): pass
        self.enterContext(patch.object(ai.asyncio, "sleep", no_sleep))

        async def once_bad(context, core):
            calls["n"] += 1
            if calls["n"] == 1:
                return "{not json"
            return await good(context, core)
        self.enterContext(patch.object(ai, "_generate_gemini_json", once_bad))
        assert len(asyncio.run(analyze(msgs(5))).classifications) == 5 and calls["n"] == 2


    def test_auth_error_stops_immediately(self):
        async def denied(context, core):
            raise AnalysisError("auth", retryable=False)
        self.enterContext(patch.object(ai, "CHUNK_MESSAGES", 5))
        self.enterContext(patch.object(ai, "_generate_gemini_json", denied))
        with self.assertRaisesRegex(AnalysisError, "auth"):
            asyncio.run(analyze(msgs(20)))


    def test_all_chunks_failing_raises(self):
        async def no_sleep(_): pass
        self.enterContext(patch.object(ai.asyncio, "sleep", no_sleep))

        async def down(context, core):
            raise AnalysisError("timeout", retryable=True)
        self.enterContext(patch.object(ai, "_generate_gemini_json", down))
        with self.assertRaises(AnalysisError):
            asyncio.run(analyze(msgs(5)))


    # --- duplicate merging / stable order / evidence rules ---------------------------------

    def test_same_person_same_work_in_different_words_is_merged(self):
        merged = merge_tasks([task("화면 디자인", ev=["m0004"]),
                              task("화면 디자인 시안", ev=["m0010"]),
                              task("화면디자인", ev=["m0012"])])
        assert len(merged) == 1
        assert merged[0].title == "화면디자인" or merged[0].title == "화면 디자인"
        assert merged[0].evidence_ids == ["m0004", "m0010", "m0012"]


    def test_different_work_or_person_is_not_merged(self):
        merged = merge_tasks([task("DB 설계", assignee="준겸"), task("DB 구현", assignee="준겸"),
                              task("화면 디자인", assignee="민수"), task("화면 디자인", assignee="주현")])
        assert len(merged) == 4


    def test_tasks_sorted_by_first_evidence(self):
        base = {"deliverable": None, "needs_review": False, "review_question": None, "change_note": None, "due_date": None}
        tasks = [{**base, "title": "PPT", "assignee_name": "주현", "evidence_ids": ["m0005"]},
                 {**base, "title": "DB 설계", "assignee_name": "준겸", "evidence_ids": ["m0003", "m0001"]}]
        self.enterContext(patch.object(ai, "_generate_gemini_json", fake_gemini(tasks=tasks)))
        result = asyncio.run(analyze(msgs(6)))
        assert [t.title for t in result.tasks] == ["DB 설계", "PPT"]
        assert result.tasks[0].evidence_ids == ["m0001", "m0003"]


    def test_task_with_only_context_evidence_is_dropped(self):
        self.enterContext(patch.object(ai, "CHUNK_MESSAGES", 5))
        self.enterContext(patch.object(ai, "CHUNK_OVERLAP", 2))
        base = {"assignee_name": "민수", "deliverable": None, "needs_review": False,
                "review_question": None, "change_note": None, "due_date": None}

        async def fake(context, core):
            cls = [{"message_id": m.id, "label": "WORK"} for m in core]
            # every chunk re-reports the task from m0004 when it is visible as context
            ids = {m.id for m in context + core}
            tasks = [{**base, "title": "화면 디자인", "evidence_ids": ["m0004"]}] if "m0004" in ids else []
            return json.dumps({"classifications": cls, "tasks": tasks, "notes": []})
        self.enterContext(patch.object(ai, "_generate_gemini_json", fake))
        result = asyncio.run(analyze(msgs(10)))
        assert len(result.tasks) == 1


    def test_cache_key_depends_on_content_only(self):
        a, b = msgs(3), msgs(3)
        assert ai.cache_key(a) == ai.cache_key(b)
        b[1] = Message(id="m0002", speaker="사람1", content="다른 내용")
        assert ai.cache_key(a) != ai.cache_key(b)


    # --- spelling variants of the same work (v3) --------------------------------------------

    def test_korean_and_english_spelling_of_same_work_merged(self):
        merged = merge_tasks([task("피피티 제작", assignee="주현", ev=["m0003"]),
                              task("PPT 만들기", assignee="주현", ev=["m0009"]),
                              task("파워포인트 작성", assignee="주현", ev=["m0011"])])
        assert len(merged) == 1
        assert merged[0].title == "PPT 만들기" or merged[0].title.startswith("PPT")
        assert merged[0].evidence_ids == ["m0003", "m0009", "m0011"]


    def test_ppt_make_and_ppt_present_stay_apart(self):
        assert len(merge_tasks([task("PPT 제작", assignee="주현"), task("PPT 발표", assignee="주현")])) == 2


    def test_unassigned_duplicate_folds_into_assigned_task(self):
        merged = merge_tasks([task("피피티 제작", assignee=None, ev=["m0002"]),
                              task("PPT 제작", assignee="주현", ev=["m0005"])])
        assert len(merged) == 1 and merged[0].assignee_name == "주현"
        assert merged[0].evidence_ids == ["m0005", "m0002"]


    def test_same_work_for_two_people_is_flagged_for_review(self):
        merged = merge_tasks([task("PPT 제작", assignee="주현"), task("피피티 제작", assignee="민수")])
        assert len(merged) == 2
        assert all(t.needs_review for t in merged)
        assert "민수" in merged[0].review_question and "주현" in merged[1].review_question


    # --- determinism (v4) ---------------------------------------------------------------------

    def test_titles_get_one_spelling_and_review_text_is_fixed(self):
        base = {"deliverable": None, "needs_review": False, "change_note": None}
        variants = [{**base, "title": "피피티 만들기", "assignee_name": "주현", "due_date": None,
                     "review_question": "마감일이 언제인지 물어보세요", "evidence_ids": ["m0001"]},
                    {**base, "title": "ppt제작", "assignee_name": "주현", "due_date": None,
                     "review_question": "다른 말투의 질문", "evidence_ids": ["m0001"]}]
        outputs = []
        for v in variants:
            self.enterContext(patch.object(ai, "_generate_gemini_json", fake_gemini(tasks=[v])))
            r = asyncio.run(analyze(msgs(3), use_cache=False))
            outputs.append((r.tasks[0].title, r.tasks[0].review_question, r.notes))
        assert outputs[0] == outputs[1] == ("PPT 제작", "마감일을(를) 확인해 주세요.", [])


    def test_chunk_results_are_cached(self):
        calls = {"n": 0}
        good = fake_gemini()

        async def counting(context, core):
            calls["n"] += 1
            return await good(context, core)
        self.enterContext(patch.object(ai, "CHUNK_MESSAGES", 5))
        self.enterContext(patch.object(ai, "_generate_gemini_json", counting))
        asyncio.run(analyze(msgs(10)))
        asyncio.run(analyze(msgs(10)))
        assert calls["n"] == 2                      # second run served from the segment cache
        asyncio.run(analyze(msgs(10), use_cache=False))
        assert calls["n"] == 4                      # "AI로 새로 분석" bypasses it
