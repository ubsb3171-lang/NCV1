import unittest

from compare_spk_sidecars import analyze


class CompareSpkSidecarsTests(unittest.TestCase):
    def test_owner_recognition_false_owner_and_label_stability(self):
        sidecars = [
            {"utteranceId": "o1", "tag": "Owner", "speakerLabel": "Owner", "speakerReliable": True},
            {"utteranceId": "o2", "tag": "Owner", "speakerLabel": "Unknown", "speakerReliable": True},
            {"utteranceId": "x1", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1", "speakerReliable": True},
            {"utteranceId": "x2", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1", "speakerReliable": True},
            {"utteranceId": "x3", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1", "speakerReliable": True},
            {"utteranceId": "x4", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1", "speakerReliable": True},
            {"utteranceId": "x5", "tag": "Other person", "speakerLabel": "Owner", "speakerReliable": True},
        ]
        report = analyze(sidecars)
        self.assertEqual(report["owner_recognition"], 0.5)
        self.assertEqual(report["false_owner"], 0.2)
        self.assertEqual(report["label_stability"], 1.0)

    def test_excludes_unreliable_rows_during_nova_speech_and_reports_separately(self):
        sidecars = [
            {"utteranceId": "o1", "tag": "Owner", "speakerLabel": "Owner", "speakerReliable": True},
            {
                "utteranceId": "o2",
                "tag": "Owner",
                "speakerLabel": "Unknown",
                "unknownReason": "grey_zone",
                "ttsOverlap": True,
                "speakerReliable": False,
            },
            {
                "utteranceId": "x1",
                "tag": "Other person",
                "speakerLabel": "Other",
                "speakerId": "other-1",
                "speakerReliable": True,
            },
            {
                "utteranceId": "x2",
                "tag": "Other person",
                "speakerLabel": "Owner",
                "speakerReliable": False,
                "ttsOverlap": True,
            },
            {
                "utteranceId": "x3",
                "tag": "Other person",
                "speakerLabel": "Owner",
                "ttsOverlap": True,
            },
        ]
        report = analyze(sidecars)
        self.assertEqual(report["owner_recognition"], 1.0)
        self.assertEqual(report["false_owner"], 0.0)
        self.assertEqual(report["counts"]["owner_total"], 1)
        self.assertEqual(report["counts"]["non_owner_total"], 1)
        unreliable = report["unreliable_during_nova_speech"]
        self.assertEqual(unreliable["count"], 2)
        self.assertEqual(unreliable["owner_total"], 1)
        self.assertEqual(unreliable["non_owner_total"], 1)
        self.assertEqual(unreliable["false_owner"], 1)
        self.assertEqual(report["reliable_unknown_rows"], 1)

    def test_verdict_go_for_advice(self):
        sidecars = [
            {"utteranceId": f"o{i}", "tag": "Owner", "speakerLabel": "Owner",
             "voicedMs": 4000, "speakerLatencyMs": 100, "speakerReliable": True}
            for i in range(100)
        ] + [
            {"utteranceId": f"x{i}", "tag": "Other person", "speakerLabel": "Other",
             "voicedMs": 4000, "speakerLatencyMs": 100, "speakerReliable": True}
            for i in range(40)
        ]
        self.assertEqual(analyze(sidecars)["verdict"], "GO for advice")

    def test_verdict_inconclusive_below_counts(self):
        sidecars = [
            {"utteranceId": f"o{i}", "tag": "Owner", "speakerLabel": "Owner",
             "voicedMs": 4000, "speakerLatencyMs": 100, "speakerReliable": True}
            for i in range(99)
        ] + [
            {"utteranceId": f"x{i}", "tag": "Other person", "speakerLabel": "Other",
             "voicedMs": 4000, "speakerLatencyMs": 100, "speakerReliable": True}
            for i in range(40)
        ]
        self.assertEqual(analyze(sidecars)["verdict"], "INCONCLUSIVE")

    def test_verdict_no_go_when_other_is_owner(self):
        sidecars = [
            {"utteranceId": f"o{i}", "tag": "Owner", "speakerLabel": "Owner",
             "voicedMs": 4000, "speakerLatencyMs": 100, "speakerReliable": True}
            for i in range(100)
        ] + [
            {"utteranceId": f"x{i}", "tag": "Other person",
             "speakerLabel": "Owner", "voicedMs": 4000,
             "speakerLatencyMs": 100, "speakerReliable": True}
            for i in range(40)
        ]
        self.assertEqual(analyze(sidecars)["verdict"], "NO-GO")


if __name__ == "__main__":
    unittest.main()
