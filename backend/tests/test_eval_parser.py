"""Regression tests for parser bugs found by the eval harness (2026-11-28, ported from the v5 eval).

Each test fails on the original v5/v8 parser.py. No database, network or AI is used.
"""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from parser import parse_chat  # noqa: E402


class EvalParserRegressionTests(unittest.TestCase):
    def test_system_lines_are_not_glued_to_previous_message_pc(self):
        txt = """--------------- 2026년 10월 26일 월요일 ---------------
가람님이 들어왔습니다.
[민수] [오후 7:10] 안녕
나래님이 나갔습니다.
[민수] [오후 7:11] PPT 누가 해?
민수님이 나래님을 초대했습니다.
[나래] [오후 7:12] 내가 할게
"""
        r = parse_chat(txt)
        self.assertEqual([m['content'] for m in r['messages']], ['안녕', 'PPT 누가 해?', '내가 할게'])
        self.assertEqual(len(r['system_lines']), 3)

    def test_system_lines_are_not_glued_to_previous_message_mobile(self):
        txt = """2026년 10월 26일 월요일
2026년 10월 26일 오후 7:10, 민수 : 안녕
2026년 10월 26일 오후 7:11, 나래님이 나갔습니다.
2026. 10. 26. 오후 7:12, 가람님이 들어왔습니다.
2026년 10월 26일 오후 7:13, 나래 : 내가 할게
"""
        r = parse_chat(txt)
        self.assertEqual([(m['speaker'], m['content']) for m in r['messages']],
                         [('민수', '안녕'), ('나래', '내가 할게')])

    def test_bare_date_line_inside_pc_message_is_content_not_header(self):
        txt = """--------------- 2026년 10월 26일 월요일 ---------------
[민수] [오후 7:10] 발표 날짜 공지
2026년 11월 12일 목요일
장소는 공학관
[가람] [오후 7:11] 확인
"""
        r = parse_chat(txt)
        self.assertEqual(r['messages'][0]['content'], '발표 날짜 공지\n2026년 11월 12일 목요일\n장소는 공학관')
        self.assertEqual(r['messages'][1]['timestamp'], '2026-10-26T19:11:00')   # was shifted to 2026-11-12

    def test_first_message_mentioning_export_words_is_kept(self):
        txt = """팀플 님과 카카오톡 대화
저장한 날짜 : 2026-11-28 01:00:00
--------------- 2026년 10월 26일 월요일 ---------------
[민수] [오후 7:10] 카카오톡 대화 내보내기 해서 올려줘
[가람] [오후 7:11] 저장한 날짜 확인해봐
"""
        r = parse_chat(txt)
        self.assertEqual([m['content'] for m in r['messages']],
                         ['카카오톡 대화 내보내기 해서 올려줘', '저장한 날짜 확인해봐'])

    def test_mobile_bare_date_header_still_works(self):
        txt = """2026년 10월 26일 월요일
2026년 10월 26일 오후 7:10, 민수 : 안녕
2026년 10월 27일 화요일
2026년 10월 27일 오전 9:00, 가람 : 다음날
"""
        r = parse_chat(txt)
        self.assertEqual([m['timestamp'] for m in r['messages']], ['2026-10-26T19:10:00', '2026-10-27T09:00:00'])

    def test_bare_date_line_inside_mobile_message_is_kept_as_content(self):
        txt = """2026년 10월 26일 월요일
2026년 10월 26일 오후 7:10, 민수 : 발표일
2026년 11월 12일 목요일
장소: 공학관
2026년 10월 26일 오후 7:11, 가람 : 확인
"""
        r = parse_chat(txt)
        self.assertEqual(r['messages'][0]['content'], '발표일\n2026년 11월 12일 목요일\n장소: 공학관')
        self.assertEqual(r['messages'][1]['timestamp'], '2026-10-26T19:11:00')


class RoomNameTests(unittest.TestCase):
    """v8.1: the chat room name from the export title becomes the default project name."""
    def test_room_name_from_each_export_format(self):
        cases = {"게임개발 캡스톤 3조 님과 카카오톡 대화\n저장한 날짜 : 2026-11-28 01:23:45\n"
                 "--------------- 2026년 11월 24일 화요일 ---------------\n[도현] [오후 7:05] 안녕\n": "게임개발 캡스톤 3조",
                 "게임개발 캡스톤 3조 카카오톡 대화\n저장한 날짜 : 2026. 11. 28. 오전 1:23\n\n2026년 11월 24일 화요일\n"
                 "2026. 11. 24. 오후 7:05, 도현 : 안녕\n": "게임개발 캡스톤 3조"}
        for txt, room in cases.items():
            self.assertEqual(parse_chat(txt)['room'], room)

    def test_no_title_means_no_room(self):
        self.assertIsNone(parse_chat('[도현] [오후 7:05] 카카오톡 대화 내보내기 해줘\n')['room'])


if __name__ == '__main__':
    unittest.main()
