"""Event catalog (data/events.json) and the seeded lockbox draw.

Display names, kinds, countries and bounding boxes are hand-set metadata for geocoding limits and
labels; they are approximate boxes around the affected areas, not measurements.
"""

from __future__ import annotations

import random
from typing import Any

LOCKBOX_SEED = 20261204


def draw_lockbox(events: list[str], seed: int = LOCKBOX_SEED) -> str:
    """The pre-registered lockbox draw: one event, uniformly, from the sorted event ids."""
    return random.Random(seed).choice(sorted(events))


# id: (name, year, kind, countries, (min_lat, min_lon, max_lat, max_lon))
CATALOG: dict[str, tuple[str, int, str, list[str], tuple[float, float, float, float]]] = {
    "california_wildfires_2018": ("California Wildfires", 2018, "wildfire", ["US"], (33.5, -124.5, 40.5, -117.5)),
    "canada_wildfires_2016": ("Fort McMurray Wildfire", 2016, "wildfire", ["CA"], (55.5, -113.5, 58.0, -109.5)),
    "cyclone_idai_2019": ("Cyclone Idai", 2019, "cyclone", ["MZ", "ZW", "MW"], (-21.5, 32.0, -13.0, 36.5)),
    "ecuador_earthquake_2016": ("Ecuador Earthquake", 2016, "earthquake", ["EC"], (-2.5, -81.1, 1.5, -78.0)),
    "greece_wildfires_2018": ("Greece Wildfires", 2018, "wildfire", ["GR"], (37.7, 23.4, 38.3, 24.2)),
    "hurricane_dorian_2019": ("Hurricane Dorian", 2019, "hurricane", ["BS", "US"], (25.0, -82.0, 36.5, -75.0)),
    "hurricane_florence_2018": ("Hurricane Florence", 2018, "hurricane", ["US"], (32.0, -81.5, 37.0, -75.4)),
    "hurricane_harvey_2017": ("Hurricane Harvey", 2017, "hurricane", ["US"], (27.5, -97.9, 31.0, -93.5)),
    "hurricane_irma_2017": ("Hurricane Irma", 2017, "hurricane", ["US", "CU", "AG"], (17.5, -83.5, 31.0, -61.5)),
    "hurricane_maria_2017": ("Hurricane Maria", 2017, "hurricane", ["PR", "DM"], (15.0, -67.5, 18.7, -61.0)),
    "hurricane_matthew_2016": (
        "Hurricane Matthew",
        2016,
        "hurricane",
        ["HT", "US", "BS", "CU"],
        (17.5, -82.5, 36.0, -71.5),
    ),
    "italy_earthquake_aug_2016": ("Central Italy Earthquake", 2016, "earthquake", ["IT"], (42.3, 12.9, 43.0, 13.6)),
    "kaikoura_earthquake_2016": ("Kaikoura Earthquake", 2016, "earthquake", ["NZ"], (-43.0, 172.5, -41.0, 174.5)),
    "kerala_floods_2018": ("Kerala Floods", 2018, "flood", ["IN"], (8.2, 74.8, 12.8, 77.4)),
    "maryland_floods_2018": ("Maryland Floods", 2018, "flood", ["US"], (38.9, -77.3, 39.6, -76.4)),
    "midwestern_us_floods_2019": ("Midwestern US Floods", 2019, "flood", ["US"], (37.0, -100.0, 43.5, -89.0)),
    "pakistan_earthquake_2019": ("Pakistan Earthquake", 2019, "earthquake", ["PK"], (32.8, 73.4, 33.6, 74.2)),
    "puebla_mexico_earthquake_2017": ("Puebla Earthquake", 2017, "earthquake", ["MX"], (18.0, -99.6, 19.8, -97.6)),
    "srilanka_floods_2017": ("Sri Lanka Floods", 2017, "flood", ["LK"], (5.9, 79.8, 7.6, 81.0)),
}


def name(event: str) -> str:
    """Display name; unknown ids (synthetic test events) fall back to the id in title case."""
    return CATALOG[event][0] if event in CATALOG else event.replace("_", " ").title()


def catalog_payload(events: list[str], lockbox: str) -> dict[str, Any]:
    out = []
    for event in sorted(events):
        display, year, kind, countries, (a, b, c, d) = CATALOG[event]
        out.append(
            {
                "id": event,
                "name": display,
                "year": year,
                "kind": kind,
                "countries": countries,
                "bbox": {"min_lat": a, "min_lon": b, "max_lat": c, "max_lon": d},
                "lockbox": event == lockbox,
            }
        )
    return {"events": out}
