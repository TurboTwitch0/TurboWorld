"""Offline checks for the publisher formats used by the directory refresh."""
import csv
import io
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_camera_directory import build, keelung, maryland, norway  # noqa: E402


class CameraDirectory(unittest.TestCase):
    def setUp(self):
        self.station = {
            "cameraId": "0629020_2", "status.stillImageAvailability": "videoOrImagesAvailable",
            "stillImageFormat": "jpeg", "stillImageUrl": "https://kamera.atlas.vegvesen.no/api/images/0629020_2",
            "description": "Bjøberg bom", "countyNumber": 33, "roadNumber": "R52",
            "orientationDescription": "MOT Gol",
        }
        self.features = [{
            "properties": self.station,
            "geometry": {"type": "Point", "coordinates": [8.19875, 60.929855]},
        }]
        self.data = {"numberMatched": 1, "numberReturned": 1, "features": self.features}

    def test_no_playlist_guessed_from_still(self):
        record, = norway(self.data)
        self.assertEqual(record, [
            "0629020_2", 60.929855, 8.19875, "Buskerud · Bjøberg bom mot Gol (R52)", False,
        ])
        self.station["videoUrl"] = "https://kamera.vegvesen.no/public/0629020_2/manifest.m3u8"
        self.assertIs(next(norway(self.data))[-1], True)
        self.station["status.stillImageAvailability"] = "videoOrImagesUnavailableDueToCameraFault"
        self.assertEqual(list(norway(self.data)), [])

    def test_mismatched_media_and_incomplete_page_are_rejected(self):
        for field, value in [
            ("videoUrl", "https://kamera.vegvesen.no/public/123_1/manifest.m3u8"),
            ("stillImageUrl", "https://other.example/image"),
            ("cameraId", "1234"),
            ("description", "<iframe>"),
        ]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.features[0]["properties"] = {**self.station, field: value}
                list(norway(self.data))
        self.features[0]["properties"] = self.station
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            list(norway({**self.data, "numberMatched": 1001}))
        with self.assertRaisesRegex(ValueError, "Missing or duplicate"):
            build(lambda name: json.dumps(self.data).encode(), "2026-12-30", ["norway"])

    @staticmethod
    def csv_file(pairs):
        body = io.StringIO()
        writer = csv.writer(body)
        writer.writerow(["CCTVID", "AuthorityCode", "PositionLat", "PositionLon", "VideoStreamURL",
                         "SurveillanceDescription", "RoadName", "RoadDirection"])
        for code, media in pairs:
            writer.writerow([code, "KEE", 25.13, 121.748, "https://cctv.klcg.gov.tw:443/" + media,
                             "信二路 義四路", "102", "E"])
        return body.getvalue().encode("utf-8-sig")

    def test_maryland_requires_an_online_public_station_on_the_listed_operator(self):
        code = "000109f6004b00a6004af03676235daa"
        listing = {
            "id": code, "commMode": "ONLINE", "opStatus": "OK", "cctvIp": "strmr5.sha.maryland.gov",
            "publicVideoURL": "https://chart.maryland.gov/Video/GetVideo/" + code,
            "cameraCategories": ["Annapolis"], "description": "US 50 AT MD 424",
            "lat": 38.96042, "lon": -76.65623,
        }
        data = [listing, {**listing, "commMode": "OFFLINE"}, {**listing, "opStatus": "COMM_FAILURE"},
                {**listing, "opStatus": "COMM_MARGINAL"}, {**listing, "publicVideoURL": ""}]
        self.assertEqual(list(maryland({"data": data})),
                         [[code, 38.96042, -76.65623, "Annapolis · US 50 AT MD 424", 5]])
        missing = "ef00c25800a7005c0055fa36c4235c0a"
        offline = {**listing, "id": missing, "cctvIp": "strmr10.sha.maryland.gov",
                   "publicVideoURL": "https://chart.maryland.gov/Video/GetVideo/" + missing}
        self.assertEqual(list(maryland({"data": [offline]})), [])
        self.assertEqual(next(maryland({"data": [{**offline, "cctvIp": "strmr3.sha.maryland.gov"}]}))[-1], 3)
        for change in [{"publicVideoURL": listing["publicVideoURL"] + "0"},
                       {"cctvIp": "strmr5.sha.maryland.gov.example.com"}, {"id": "../"}]:
            with self.assertRaisesRegex(ValueError, "CHART"):
                list(maryland({"data": [{**listing, **change}]}))

    def test_keelung_review_is_bound_to_id_and_media_address(self):
        path = Path(__file__).resolve().parents[1] / "scripts" / "keelung-stations.json"
        reviewed = list(json.loads(path.read_text(encoding="utf-8")).items())
        raw = self.csv_file([*reviewed, ("T999999", "12345678")])
        rows = list(keelung(raw))
        self.assertEqual([(item[0], item[-1]) for item in rows], reviewed)
        self.assertIn("信二路", rows[0][3])
        with self.assertRaisesRegex(ValueError, "approved station"):
            list(keelung(self.csv_file(reviewed[1:])))
        with self.assertRaisesRegex(ValueError, "changed Keelung"):
            list(keelung(self.csv_file([*reviewed[1:], (reviewed[0][0], reviewed[1][1])])))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            duplicate = self.csv_file(reviewed + reviewed[:1])
            build(lambda name: duplicate, "2026-12-30", ["keelung"])


if __name__ == "__main__":
    unittest.main()
