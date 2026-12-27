import unittest

from compare_spk_sidecars import analyze


class CompareSpkSidecarsTests(unittest.TestCase):
    def test_owner_recognition_false_owner_and_label_stability(self):
        sidecars = [
            {"utteranceId": "o1", "tag": "Owner", "speakerLabel": "Owner"},
            {"utteranceId": "o2", "tag": "Owner", "speakerLabel": "Unknown"},
            {"utteranceId": "x1", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1"},
            {"utteranceId": "x2", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1"},
            {"utteranceId": "x3", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1"},
            {"utteranceId": "x4", "tag": "Other person", "speakerLabel": "Other", "speakerId": "other-1"},
            {"utteranceId": "x5", "tag": "Other person", "speakerLabel": "Owner"},
        ]
        report = analyze(sidecars)
        self.assertEqual(report["owner_recognition"], 0.5)
        self.assertEqual(report["false_owner"], 0.2)
        self.assertEqual(report["label_stability"], 1.0)


if __name__ == "__main__":
    unittest.main()
