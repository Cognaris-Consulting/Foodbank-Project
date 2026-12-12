# County data

Public totals for Montgomery County, the six counties that border it, four more Houston-area counties, and the food bank's 21 ZIP codes. Downloaded December 12, 2026.

This is background for the team and the demo video. It is not part of the event's sample data in `data/`, and the app does not use it.

| County | Food insecure people | Rate | Child rate | Median household income | Poverty rate |
|---|---|---|---|---|---|
| Montgomery | 105,780 | 15.5% | 21.0% | $97,701 | 9.4% |
| Harris | 974,280 | 20.1% | 27.9% | $74,983 | 16.3% |
| Liberty | 20,500 | 19.8% | 23.9% | $68,703 | 18.7% |
| San Jacinto | 5,860 | 20.6% | 29.5% | $65,364 | 18.4% |
| Walker | 14,970 | 18.7% | 27.7% | $52,324 | 18.4% |
| Grimes | 5,410 | 17.3% | 26.3% | $69,803 | 14.6% |
| Waller | 9,790 | 15.9% | 24.7% | $80,397 | 14.6% |
| Fort Bend | 105,290 | 11.8% | 17.7% | $114,041 | 7.6% |
| Brazoria | 56,890 | 14.5% | 20.3% | $97,993 | 7.4% |
| Galveston | 61,390 | 17.1% | 23.6% | $86,105 | 11.7% |
| Chambers | 7,820 | 15.2% | 20.8% | $109,804 | 11.9% |

## Files

- `county-data.xlsx`: everything below in one workbook, with sources on the first sheet
- `counties.csv`: 11 counties, 41 columns
- `zip_codes.csv`: 21 ZIP codes, with population, income, poverty, SNAP, housing and charitable giving
- `giving_by_income.csv`: charitable gifts deducted, by county and income group
- `unemployment_by_month.csv`: monthly unemployment rates since January 2025

In the CSV files, rates are decimals: 0.155 means 15.5%.

## Sources

- **Food insecurity:** Feeding America, [Map the Meal Gap](https://map.feedingamerica.org/county/2024/overall/texas/county/montgomery), 2024 estimates
- **Population, income, poverty, SNAP, housing:** U.S. Census Bureau, American Community Survey 5-year estimates, 2020 to 2024, through [Census Reporter](https://censusreporter.org)
- **Charitable giving:** IRS [Statistics of Income](https://www.irs.gov/statistics/soi-tax-stats-county-data), tax year 2023
- **Unemployment:** U.S. Bureau of Labor Statistics, not seasonally adjusted; the latest month is preliminary
- **Health and housing:** [County Health Rankings & Roadmaps](https://www.countyhealthrankings.org), 2025 release

## Before you use it

- These are real public totals. The donors in `data/` are invented, so don't present the two as linked.
- Don't use ZIP code wealth to rank donors unless the food bank agrees.
- IRS giving counts only gifts deducted by people who itemize, so true giving is higher.
- Census figures for small counties and ZIP codes have wide margins of error.
