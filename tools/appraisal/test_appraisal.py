"""Run: python3 -m unittest discover tools/appraisal   (every record here is invented)"""
import unittest

from lookup import lookup, normal, value_band, years_band
from slim import COLUMNS, FIELDS, PROTECTED_FLAGS, slim


def record(flag=None, **values):
    line = [" "] * 9100
    base = dict(prop_id="1", prop_type_cd="R", situs_num="12", situs_street="SAMPLE", situs_street_suffix="LN",
                situs_city="CONROE", situs_zip="77301", market_value="00000000350000", deed_dt="06-01-2010",
                legal_acreage="0000000000002500")
    for name, text in {**base, **values}.items():
        first, _ = FIELDS[name]
        line[first - 1 : first - 1 + len(text)] = text
    for position in PROTECTED_FLAGS.values():
        line[position - 1] = "F"
    if flag:
        line[PROTECTED_FLAGS[flag] - 1] = "T"
    line[608:628] = "OWNER NAME GOES HERE"
    return "".join(line) + "\r\n"


class Slim(unittest.TestCase):
    def test_keeps_only_four_columns(self):
        rows, _ = slim([record()])
        self.assertEqual(rows, [["12 SAMPLE LN, CONROE, 77301", 350000, "2010-06-01", "0.2500"]])
        self.assertEqual(len(COLUMNS), 4)
        self.assertNotIn("OWNER", str(rows))

    def test_every_protected_flag_drops_the_property(self):
        for flag in PROTECTED_FLAGS:
            self.assertEqual(slim([record(flag)])[0], [], flag)

    def test_protected_co_owner_drops_the_property(self):
        flag = "appr_confidential_flag"
        self.assertEqual(slim([record(), record(flag)])[0], [])
        self.assertEqual(slim([record(flag), record()])[0], [])

    def test_impossible_deed_year_is_unknown(self):
        self.assertEqual(slim([record(deed_dt="04-22-3202")])[0][0][2], "")

    def test_several_owners_make_one_row(self):
        self.assertEqual(len(slim([record(), record()])[0]), 1)


class Lookup(unittest.TestCase):
    rows = [{"situs_address": "12 SAMPLE LN, CONROE, 77301", "market_value": "350000", "deed_date": "2010-06-01", "acreage": "12.0"}]

    def test_match(self):
        self.assertEqual(lookup(self.rows, "12 Sample Lane", "77301"),
                         {"matches": 1, "match_confidence": "high", "home_value_band": "200k_400k",
                          "years_in_home_band": "10_19", "large_land": "yes"})

    def test_wrong_zip_or_two_matches_give_no_bands(self):
        self.assertEqual(lookup(self.rows, "12 Sample Ln", "77302")["matches"], 0)
        self.assertNotIn("home_value_band", lookup(self.rows * 2, "12 Sample Ln", "77301"))

    def test_bands(self):
        self.assertEqual([value_band(v) for v in (0, 199999, 200000, 2000000)], ["", "under_200k", "200k_400k", "2m_plus"])
        self.assertEqual(years_band("2025-01-01"), "under_3")
        self.assertEqual(years_band(""), "")
        self.assertEqual(normal("12 N. Sample Street, Apt 4"), "12 N SAMPLE ST UNIT 4")


if __name__ == "__main__":
    unittest.main()
