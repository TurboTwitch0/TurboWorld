"""Offline checks for the publisher formats used by the directory refresh."""
import csv
import io
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_camera_directory import (  # noqa: E402
    aviation_weather, meteoswiss,
    build, calgary, catalonia, chmi, foto_webcams, galicia, keelung, metno, luxembourg, maryland, norway, spain, xml_root,
)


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
        other = "1201953f005200330063d336c4235c0a"
        pair = [{**listing, "name": "US 50 C-323"}, {
            **listing, "id": other, "name": "US 50 C-324",
            "publicVideoURL": "https://chart.maryland.gov/Video/GetVideo/" + other,
        }]
        roads = list(maryland({"data": pair}))
        self.assertEqual([r[3] for r in roads], ["Annapolis · US 50 AT MD 424 · C-323",
                                                 "Annapolis · US 50 AT MD 424 · C-324"])
        self.assertEqual([r[0] for r in roads], [code, other])
        self.assertEqual(next(maryland({"data": pair[:1]}))[3], "Annapolis · US 50 AT MD 424")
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


class ReviewedRoads(unittest.TestCase):
    def test_dgt_requires_reviewed_ids_and_matching_publisher_urls(self):
        xml = b"""<payload xmlns="urn:datex">
        <device id="3">
          <typeOfDevice>camera</typeOfDevice>
          <deviceUrl>https://etraffic.dgt.es/camarasEtraffic/3.jpg</deviceUrl>
          <pointLocation>
            <pointCoordinates><latitude>41.9811</latitude><longitude>-4.4348</longitude></pointCoordinates>
            <roadName>A-62</roadName><kilometerPoint>78.5</kilometerPoint><province>PALENCIA</province>
          </pointLocation>
        </device><device id="4" /></payload>"""
        self.assertEqual(list(spain(xml, {"3"})), [["3", 41.9811, -4.4348, "A-62 · km 78.5 · Palencia"]])
        self.assertEqual(list(spain(xml, {"12"})), [])
        for before, after in [(b"3.jpg", b"4.jpg"), (b"dgt.es", b"example.org"),
                              (b"-4.4348", b"-79.2"), (b"78.5", b"bad")]:
            with self.subTest(after=after), self.assertRaises(ValueError):
                list(spain(xml.replace(before, after), {"3"}))
        with self.assertRaisesRegex(ValueError, "Missing reviewed"):
            build(lambda _: b"<payload/>", "2026-12-30", ["spain"])

    def test_cita_cross_checks_view_map_and_commune_even_with_enclaves(self):
        xml = b"""<kml xmlns="http://www.opengis.net/kml/2.2">
        <Placemark id="camera_3">
          <name>A6 - Camera 3</name>
          <description><![CDATA[<iframe src="https://www.cita.lu/webcam/map/3"></iframe>]]></description>
          <Point><coordinates>5.921276,49.636941,0</coordinates></Point>
        </Placemark>
        <Placemark id="camera_51" /></kml>"""
        outer = [[5.8, 49.5], [6, 49.5], [6, 49.7], [5.8, 49.7], [5.8, 49.5]]
        inner = [[5.9, 49.6], [5.95, 49.6], [5.95, 49.65], [5.9, 49.65], [5.9, 49.6]]

        def commune(name, rings):
            return {"properties": {"COMMUNE": name},
                    "geometry": {"type": "MultiPolygon", "coordinates": [rings]}}

        areas = {"communes": {"features": [commune("Outside", [outer, inner]), commune("Steinfort", [inner])]}}
        self.assertEqual(list(luxembourg(xml, areas, {"3"})),
                         [["3", 49.636941, 5.921276, "A6 · Steinfort · Camera 3"]])
        for before, after in [(b"Camera 3", b"Camera 4"), (b"map/3", b"map/33"),
                              (b"5.921276", b"6.34"), (b"49.636941", b"5")]:
            with self.subTest(after=after), self.assertRaises(ValueError):
                list(luxembourg(xml.replace(before, after), areas, {"3"}))
        areas["communes"]["features"].append(commune("Overlapping", [outer]))
        with self.assertRaisesRegex(ValueError, "Ambiguous"):
            list(luxembourg(xml, areas, {"3"}))

    def test_catalonia_uses_the_reviewed_operators_own_location(self):
        record = b"""<cameres><font>SCT</font>
          <link>http://mct.gencat.cat/mct2bo/RenderService?sctidcam=nc85.gif</link>
          <carretera>B-20</carretera><pk>1.75</pk><municipi>EL PRAT DE LLOBREGAT</municipi>
          <Point srsName="http://www.opengis.net/gml/srs/epsg.xml#4326">
            <coordinates>2.1,41.3</coordinates>
          </Point></cameres>"""
        def rows(second):
            return list(catalonia(b"<feed>" + record + second + b"</feed>", {"nc85"}))
        expected = [["nc85", 41.3, 2.1, "B-20 · El Prat de Llobregat · km 1.75"]]
        self.assertEqual(rows(record), expected)
        for match, replacement in [(b"SCT", b"Other"), (b"gencat.cat/", b"example.org/"),
                                   (b"nc85.gif", b"nc1.gif"), (b"nc85.gif", b"nc85.gif?other=1")]:
            self.assertEqual(rows(record.replace(match, replacement).replace(b"41.3", b"41.4")), expected)
        for match, replacement in [(b"4326", b"3857"), (b"41.3", b"2.7"), (b"2.1,", b"2.11,")]:
            with self.subTest(replacement=replacement), self.assertRaises(ValueError):
                rows(record.replace(match, replacement))

    def test_calgary_uses_the_locator_in_the_published_address(self):
        station = {
            "camera_url": {"url": "https://trafficcam.calgary.ca/loc0.jpg", "description": "Camera 1"},
            "camera_location": " Glenmore  Trail / Macleod Trail S ",
            "point": {"type": "Point", "coordinates": [-114.071586, 50.993989]},
        }
        self.assertEqual(list(calgary([station], {"0"})), [
            ["0", 50.993989, -114.071586, "Glenmore Trail / Macleod Trail S"],
        ])
        self.assertEqual(list(calgary([station], {"1"})), [])
        for url in ("https://trafficcam.calgary.ca/loc00.jpg", "https://other.example/loc0.jpg",
                    "https://trafficcam.calgary.ca/loc0.jpg?query"):
            with self.assertRaises(ValueError):
                list(calgary([{**station, "camera_url": {"url": url}}], {"0"}))
        with self.assertRaises(ValueError):
            list(calgary([{**station, "point": {"type": "Point", "coordinates": [51, -114]}}], {"0"}))

    def test_public_norwegian_observations_require_current_first_party_links(self):
        info = (b"<tr><td>[OK]</td><td>Site:webcam_boe [MET OBS]<br>"
                b"Lokasjon:B&oslash; i Vester&aring;len<br>Posisjon:68.6072 14.4347<br>"
                b"Status:test<br><a href=last/site1_webcam_boe.jpg>"
                b"<img src=last/site1_webcam_boe.jpg width=200></a></td></tr>")
        self.assertEqual(list(metno(info, {"boe"})),
                         [["boe", 68.6072, 14.4347, "Bø i Vesterålen", True]])
        self.assertEqual(list(metno(info, {"drag"})), [])
        self.assertEqual(list(metno(info.replace(b"MET OBS", b"COAT"), {"boe"})), [])
        for value in (info.replace(b"[OK]", b"[OFF]"), info.replace(b"src=last/", b"src=archive/"),
                      info.replace(b"href=last/", b"href=https://example.net/"),
                      info.replace(b"Status:test", b"Status:inactive")):
            with self.assertRaises(ValueError):
                list(metno(value, {"boe"}))

    def test_czech_camera_bearings_keep_the_station_and_use_north_for_s(self):
        station = {"name": "Praha-Libuš", "file": "praha_libus2", "smer": "S",
                   "lat": "50.007", "lon": "14.446"}
        entries = [station, {**station, "file": "pilot"}]
        self.assertEqual(list(chmi(entries, {"praha_libus2"})), [
            ["praha_libus2", 50.007, 14.446, "Praha-Libuš", "North"]])
        for change in [{"smer": "?"}, {"file": "../x"}, {"lat": "14.3"}]:
            entry = {**station, **change}
            with self.assertRaises(ValueError):
                list(chmi([entry], {entry["file"]}))

    def test_aviation_weather_excludes_off_grid_unlisted_partner_and_changed_images(self):
        url = "https://api.aviationwx.org/v1/airports/4s9/webcams/0/image"
        row = {"index": 0, "operator": "aviationwx", "name": "Northwest", "image_url": url,
               "images": [{"url": url + "?size=720", "format": "jpg", "height": 720}]}
        field = {"id": "4s9", "name": "Mulino State Airport", "country": "US", "region_name": "Oregon",
                 "lat": 45.2, "lon": -122.6, "icao": None, "faa": "4S9", "has_webcams": True, "unlisted": False,
                 "maintenance": False, "limited_availability": False, "url": "https://4s9.aviationwx.org/",
                 "webcams": [row]}
        meta = {"coordinate_system": "WGS84", "attribution": "Weather data from AviationWX.org"}

        def read(value, info=meta):
            return list(aviation_weather({"success": True, "meta": info, "airports": [value]}, {"4s9-0"}))

        self.assertEqual(read(field), [["4s9-0", 45.2, -122.6, "Northwest", "Mulino State Airport",
                                        "US", "Oregon", "", "4S9"]])
        for change in [{"unlisted": True}, {"maintenance": True}, {"limited_availability": True},
                       {"url": "https://example.com/"}, {"icao": "K4S9"}, {"lon": -10}]:
            with self.assertRaises(ValueError):
                read({**field, **change})
        for change in [{"operator": "partner"}, {"image_url": url + "x"}, {"images": []},
                       {"images": [{**row["images"][0], "url": url + "?size=1080"}]}]:
            with self.assertRaises(ValueError):
                read({**field, "webcams": [{**row, **change}]})
        with self.assertRaises(ValueError):
            read(field, {**meta, "attribution": "New notice"})

    def test_meteoswiss_matches_the_published_station_and_original_thumbnail(self):
        key = "b" * 32
        link = "https://backend.roundshot.com/cams/" + key + "/thumbnail"
        item = {"network": "messnetz-webcams", "station_type": "Weather cam", "station_name": "La Dôle",
                "id": "DOL", "altitude": "1677", "latlong": [46.42, 6.10], "roundshot": {"thumbnail": link}}
        data = {"stations": [item, {"id": "BAD"}]}
        self.assertEqual(list(meteoswiss(data, {"DOL"})), [["DOL", 46.42, 6.1, "La Dôle", key, 1677]])
        for change in [{"network": "other"}, {"latlong": [6.1, 46.42]}, {"station_type": "Station"},
                       {"altitude": "4999"}, {"altitude": "-2200"}, {"altitude": "1500ft"},
                       {"roundshot": {"thumbnail": link + "?x=1"}},
                       {"roundshot": {"thumbnail": link.replace("roundshot.com", "bad.example")}}]:
            with self.assertRaises(ValueError):
                list(meteoswiss({"stations": [{**item, **change}]}, {"DOL"}))

    def test_galicia_requires_matching_full_and_small_images_from_the_same_station(self):
        base = "https://www.meteogalicia.gal/datosred/camaras/MeteoGalicia/Ribadeoporto/"
        row = {"idCamara": 14, "nomeCamara": "Ribadeo", "concello": "Ribadeo",
               "lat": 43.5412, "lon": -7.03614, "imaxeCamara": base + "ultima.jpg",
               "imaxeCamaraMini": base + "miniUltima.jpg"}
        self.assertEqual(list(galicia({"listaCamaras": [row, {"idCamara": 2}]}, {"14"})), [
            ["14", 43.5412, -7.03614, "Ribadeo", "Ribadeo", "Ribadeoporto"]])
        for change in [{"imaxeCamaraMini": base.replace("Ribadeoporto", "Other") + "miniUltima.jpg"},
                       {"imaxeCamara": base.replace("www.", "example.net/") + "ultima.jpg"},
                       {"imaxeCamara": base + "../ultima.jpg"}, {"lon": 7.03614}]:
            with self.assertRaises(ValueError):
                list(galicia({"listaCamaras": [{**row, **change}]}, {"14"}))

    def test_galicia_rejects_http_success_without_a_directory(self):
        for response in (b'{"listaCamaras":null}', b'{"listaCamaras":[]}', b'{}', b'null'):
            with self.subTest(response=response), self.assertRaisesRegex(ValueError, "MeteoGalicia"):
                build(lambda source: response, "2027-01-01", ["galicia"])

    def test_photos_only_from_the_official_foto_webcam_directory(self):
        base = "https://www.foto-webcam.eu/webcam/bisamberg/"
        site = {"id":"bisamberg", "name":"Wien Bisamberg", "country":"at",
                "latitude":48.31067, "longitude":16.38251, "elevation":305,
                "captureInterval":600, "partner":False, "hidden":False, "offline":False,
                "link":base, "localLink":"/webcam/bisamberg/", "imgurl":base+"current/400.jpg"}

        def wrapped(entry):
            return ('/**/fwDatei("kameraliste",' + json.dumps({"cams":[entry]}) + ');').encode()

        def read(entry):
            return list(foto_webcams(wrapped(entry), {entry["id"]}))

        self.assertEqual(read(site)[0][3:], ["Wien Bisamberg", "Austria", 305, 600])
        self.assertEqual(read({**site, "captureInterval":300})[0][-1], 600)
        self.assertEqual(list(foto_webcams(wrapped(site), {"unreviewed"})), [])
        for field, value in (("id","../other"), ("country","xx"), ("hidden",True), ("offline",True),
                             ("private",True), ("disabled",True), ("password",True), ("internal",True),
                             ("restricted",True), ("login",True), ("livestream",True),
                             ("partner",True), ("link","https://example.org"), ("imgurl",base+"current/720.jpg"),
                             ("elevation","unknown"), ("latitude",3), ("captureInterval",15)):
            with self.subTest(field=field), self.assertRaises(ValueError):
                read({**site, field:value})
        with self.assertRaises(ValueError):
            list(foto_webcams(wrapped(site)+b" extra();", {"bisamberg"}))

    def test_catalogues_never_expand_xml_entities(self):
        doc = '<!DOCTYPE t [<!ENTITY name "text">]><t>&name;</t>'
        for data in (doc.encode(), doc.encode("utf-16"), b"<!ENTITY name 'test'>"):
            with self.subTest(data=data), self.assertRaisesRegex(ValueError, "XML declaration"):
                xml_root(data)


if __name__ == "__main__":
    unittest.main()
