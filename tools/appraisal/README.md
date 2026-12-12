# Home value lookup

Shows that a street address can be turned into a home value band on a laptop, from a free public file, with nothing sent anywhere. It supports factors 4 to 6 in `docs/plan.md`. **The demo doesn't use it:** the invented donors have no addresses, so the demo's capacity values are invented.

## Result

Tested December 12, 2026 on the 2026 certified roll, with one public building, the food bank's own address:

| Looked up | Match | Value band | Years in home | 10+ acres |
|---|---|---|---|---|
| 1 Food for Life Way, 77385 | high | `2m_plus` | unknown (no deed date listed) | no |

## How to run it

Needs only Python 3. Keep the county's file and the output **outside this repo**: they list real addresses, and the county's file lists owners by name.

1. Download "Certified Appraisal Roll 2026" from https://mcad-tx.org/appraisal-data-exports
2. `python3 tools/appraisal/slim.py ROLL.zip SLIM.csv`
3. `python3 tools/appraisal/lookup.py SLIM.csv "1 Food for Life Way" 77385`

Tests, on invented records: `python3 -m unittest discover tools/appraisal`

## What it keeps and drops

- **Keeps:** the property's address, market value, deed date, acreage
- **Never reads:** owner names, mailing addresses, exemption flags
- **Leaves out completely:** any property whose owner is marked confidential or address-suppressed
- **Shows:** bands, not exact values. No match, or more than one, gives no bands

## The county file

394 MB zip, 14 GB unpacked. The property file inside is 4 GB of fixed-width text with 406,133 rows. The script reads it straight from the zip in under a minute.

| Needed | County field (position) |
|---|---|
| Address | `situs_num` (4460), `situs_street_prefx` (1040), `situs_street` (1050), `situs_street_suffix` (1100), `situs_unit` (4475), `situs_city` (1110), `situs_zip` (1140) |
| Market value | `market_value` (4214) |
| Deed date | `deed_dt` (2034), as MM-DD-YYYY |
| Acreage | `legal_acreage` (1660), 4 decimals; `land_acres` (2772) as backup |
| Protected owners | `py_`, `jan1_` and `appr_` versions of `confidential_flag` (990, 2569, 4859) and `address_suppress_flag` (991, 2570, 4860) |

The slim file has 296,586 properties. 286,155 of their addresses appear only once, so most can be matched cleanly.

## What it can't do

- **Count other properties (factor 6).** That needs owner names or mailing addresses to connect properties, and this drops both on purpose. Only "10 acres or more" at the same address works. Leave `property_count` blank unless the food bank decides otherwise.
- **Know who lives there.** A donor may rent, so a home's value may not be theirs.
- **Be sure of "years in the home."** A deed date can change for other reasons, such as moving a home into a trust. About 6% of properties have none.
- **Tell a house from a store or an empty lot.** It matches any real estate at the address.
- **Cover donors outside Montgomery County.** Each county has its own file.

## Before using it on real donors

The food bank would need to agree first. The event's rules say not to bring in outside data about individuals, and the food bank is still settling its own rules for donor data.
