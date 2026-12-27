# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Write the development fixtures in contracts/fixtures/ (deterministic, standard library only).

Usage, from the repo root:

    uv run contracts/tools/make_fixtures.py          # rewrite every fixture
    uv run contracts/tools/make_fixtures.py --check  # fail if a committed fixture is stale

Everything here is synthetic: the events are named "Synthetic ...", the messages come from
templates, and the scores, thresholds and results come from a small simulation, never from a
real dataset or a real run. Every file says "fixture": true, so the production guard refuses it.

The files agree with each other because they come from one seeded simulation:
- messages get an 8-dimensional unit vector near their class prototype; the fixture model only
  weights those 8 dimensions, so golden-scores.json can be recomputed from embedding_head alone;
- thresholds are a real Clopper-Pearson fixed-sequence scan over synthetic calibration scores;
- the replay corpus, event stats, hero sample and the SSE mock run all share the same messages.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import re
import sys
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "contracts" / "fixtures"

SEED = 20261201
COMMIT = "0000000"
GENERATED_AT = "2026-12-01T00:00:00Z"
RECORDED_AT = datetime(2026, 12, 5, 9, 0, 0, tzinfo=UTC)

CLASSES = (
    "caution_and_advice",
    "displaced_people_and_evacuations",
    "infrastructure_and_utility_damage",
    "injured_or_dead_people",
    "missing_or_found_people",
    "not_humanitarian",
    "other_relevant_information",
    "requests_or_urgent_needs",
    "rescue_volunteering_or_donation_effort",
    "sympathy_and_support",
)
P0 = ("injured_or_dead_people", "missing_or_found_people", "requests_or_urgent_needs")
REQUESTS = "requests_or_urgent_needs"
ALPHAS = (0.02, 0.05, 0.1)
DELTA = 0.05
DELTA_SCORE = DELTA / 2
EMB_DIM = 384
HEAD_DIM = 8
AUDIT_RATE = 0.03
AUDIT_SEED = 7231205
SPEED = 300
ON_DUTY = {"on_duty": True, "decided": 0, "corrected": 0}
TWITTER_EPOCH_MS = 1288834974657
MODEL_VERSION = "fixture"
CALIBRATION_VERSION = "fixture"
LLM_MODEL = "fixture/extractor:free"
HERO_EVENT = "synthetic_hurricane_2017"
HERO_MODEL = f"loeo-{HERO_EVENT}"
DOUBT_BAND = 0.6  # below-line messages with g at or above this are checked by the LLM
LIKELY_URGENT = 0.5  # cards from this priority on are called urgent; from this s1 on they lead the queue
# The team that handles a need (backend/crates/core/src/agent.rs, team_for).
TEAMS = {
    "sar": ("rescue", "evacuation", "missing_person"),
    "medical": ("medical",),
    "logistics": ("food", "water", "shelter", "power", "transport", "other"),
}

# The server's word net, read from its source so there is one pattern.
WORD_NET = ROOT / "backend" / "crates" / "core" / "src" / "net.rs"
DISTRESS = re.compile("".join(re.findall(r'^\s*r"(.*)",$', WORD_NET.read_text(encoding="utf-8"), re.M)))

# Simulation knobs, tuned so the score distributions look like a usable but imperfect classifier.
W_SCALE = 10.0
NOISE_GAIN = 0.9
PROTO_STRENGTH = (0.55, 1.45)


# ------------------------------------------------------------------------------------ helpers


def r6(x: float) -> float:
    return round(x, 6) + 0.0


def r8(x: float) -> float:
    return round(x, 8) + 0.0


def iso(dt: datetime) -> str:
    text = dt.astimezone(UTC).isoformat(timespec="milliseconds")
    return text.replace("+00:00", "Z")


def iso_ms(ms: int) -> str:
    return iso(datetime.fromtimestamp(ms / 1000, tz=UTC))


def uuid7(ms: int, seq: int) -> str:
    """A UUIDv7-shaped id from a millisecond timestamp and a counter (deterministic)."""
    t = f"{ms & 0xFFFFFFFFFFFF:012x}"
    return (
        f"{t[:8]}-{t[8:]}-7{(seq >> 48) & 0xFFF:03x}-{0x8000 | ((seq >> 32) & 0x3FFF):04x}-{seq & 0xFFFFFFFFFFFF:012x}"
    )


def unit(v: list[float]) -> list[float]:
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v]


def softmax(logits: list[float]) -> list[float]:
    m = max(logits)
    e = [math.exp(x - m) for x in logits]
    s = sum(e)
    return [x / s for x in e]


def provenance() -> dict[str, Any]:
    return {"commit": COMMIT, "generated_at": GENERATED_AT, "fixture": True}


def store_g(g: float, passed: bool) -> float:
    """Round g without flipping the decision passed = g >= 1."""
    out = r6(g)
    if not passed and out >= 1.0:
        out = 0.999999
    return out


# ------------------------------------------------------------------- Clopper-Pearson (stdlib)


def _betacf(a: float, b: float, x: float) -> float:
    fpmin = 1e-300
    qab, qap, qam = a + b, a + 1.0, a - 1.0
    c, d = 1.0, 1.0 - qab * x / qap
    d = 1.0 / (d if abs(d) > fpmin else fpmin)
    h = d
    for m in range(1, 1000):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > fpmin else fpmin)
        c = 1.0 + aa / c
        c = c if abs(c) > fpmin else fpmin
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > fpmin else fpmin)
        c = 1.0 + aa / c
        c = c if abs(c) > fpmin else fpmin
        de = d * c
        h *= de
        if abs(de - 1.0) < 1e-15:
            break
    return h


def betainc(a: float, b: float, x: float) -> float:
    """Regularised incomplete beta I_x(a, b)."""
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    log_bt = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log1p(-x)
    bt = math.exp(log_bt)
    if x < (a + 1.0) / (a + b + 2.0):
        return bt * _betacf(a, b, x) / a
    return 1.0 - bt * _betacf(b, a, 1.0 - x) / b


def betaincinv(a: float, b: float, p: float) -> float:
    lo, hi = 0.0, 1.0
    for _ in range(80):
        mid = (lo + hi) / 2
        if betainc(a, b, mid) < p:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def cp_upper(k: int, n: int, delta: float) -> float:
    """One-sided Clopper-Pearson upper bound at confidence 1 - delta."""
    return 1.0 if k >= n else betaincinv(k + 1, n - k, 1.0 - delta)


def cp_lower(k: int, n: int, delta: float) -> float:
    """One-sided Clopper-Pearson lower bound at confidence 1 - delta."""
    return 0.0 if k <= 0 else betaincinv(k, n - k + 1, delta)


def _ln_beta(a: float, b: float) -> float:
    return math.lgamma(a) + math.lgamma(b) - math.lgamma(a + b)


def _ln_mixture(k: int, n: int, p: float, above: bool) -> float:
    """ln of the beta-mixture test martingale against rate <= p (above) or rate >= p (below)."""
    a, b = k + 1.0, n - k + 1.0
    mass = 1.0 - betainc(a, b, p) if above else betainc(a, b, p)
    if mass <= 0.0:
        return -math.inf
    norm = math.log1p(-p) if above else math.log(p)
    return _ln_beta(a, b) + math.log(mass) - norm - k * math.log(p) - (n - k) * math.log1p(-p)


def cs_lower(k: int, n: int, delta: float) -> float:
    """Anytime-valid lower bound of the running miss rate (siaga_core::stats::cs_lower)."""
    if k <= 0:
        return 0.0
    level, lo, hi = math.log(1.0 / delta), 1e-12, k / n
    for _ in range(80):
        mid = (lo + hi) / 2
        if _ln_mixture(k, n, mid, above=True) >= level:
            lo = mid
        else:
            hi = mid
    return hi


def cs_upper(k: int, n: int, delta: float) -> float:
    """Anytime-valid upper bound of the running miss rate (siaga_core::stats::cs_upper)."""
    if k >= n:
        return 1.0
    level, lo, hi = math.log(1.0 / delta), k / n, 1.0 - 1e-12
    for _ in range(80):
        mid = (lo + hi) / 2
        if _ln_mixture(k, n, mid, above=False) >= level:
            hi = mid
        else:
            lo = mid
    return lo


def cp_interval(k: int, n: int) -> tuple[float, float]:
    """Two-sided 95% Clopper-Pearson interval."""
    return cp_lower(k, n, 0.025), cp_upper(k, n, 0.025)


# ----------------------------------------------------------------------------- the world


@dataclass(frozen=True)
class Event:
    id: str
    name: str
    year: int
    kind: str
    countries: tuple[str, ...]
    bbox: tuple[float, float, float, float]  # min_lat, min_lon, max_lat, max_lon
    lockbox: bool
    hazard: str
    cities: tuple[str, ...]
    counts: dict[str, int]
    noise: float
    hours: float
    start: datetime


def counts(*values: int) -> dict[str, int]:
    return dict(zip(CLASSES, values, strict=True))


EVENTS = (
    Event(
        id=HERO_EVENT,
        name="Synthetic Hurricane",
        year=2017,
        kind="hurricane",
        countries=("US",),
        bbox=(27.5, -97.9, 31.0, -93.5),
        lockbox=False,
        hazard="storm",
        cities=(
            "Houston",
            "Pasadena",
            "Baytown",
            "Pearland",
            "League City",
            "Dickinson",
            "Friendswood",
            "Galveston",
            "Beaumont",
            "Port Arthur",
            "Rockport",
            "Victoria",
            "Conroe",
            "Katy",
        ),
        counts=counts(60, 50, 70, 24, 16, 90, 110, 36, 84, 60),
        noise=0.85,
        hours=72,
        start=datetime(2017, 9, 1, 2, 0, tzinfo=UTC),
    ),
    Event(
        id="synthetic_earthquake_2016",
        name="Synthetic Earthquake",
        year=2016,
        kind="earthquake",
        countries=("EC",),
        bbox=(-2.5, -81.1, 1.5, -78.0),
        lockbox=False,
        hazard="earthquake",
        cities=("Portoviejo", "Manta", "Pedernales", "Esmeraldas", "Jama", "Chone"),
        counts=counts(750, 900, 1350, 600, 300, 1050, 1650, 450, 1350, 600),
        noise=0.8,
        hours=96,
        start=datetime(2016, 4, 17, 0, 0, tzinfo=UTC),
    ),
    Event(
        id="synthetic_flood_2018",
        name="Synthetic Flood",
        year=2018,
        kind="flood",
        countries=("IN",),
        bbox=(8.2, 74.8, 12.8, 77.4),
        lockbox=False,
        hazard="flood",
        cities=("Kochi", "Thrissur", "Alappuzha", "Chengannur", "Aluva", "Pathanamthitta"),
        counts=counts(2100, 3000, 3300, 1680, 1200, 2700, 3900, 1440, 3180, 1500),
        noise=0.9,
        hours=120,
        start=datetime(2018, 8, 15, 0, 0, tzinfo=UTC),
    ),
    Event(
        id="synthetic_cyclone_2019",
        name="Synthetic Cyclone",
        year=2019,
        kind="cyclone",
        countries=("MZ", "ZW"),
        bbox=(-21.5, 32.5, -17.0, 35.5),
        lockbox=False,
        hazard="cyclone",
        cities=("Beira", "Dondo", "Chimoio", "Buzi", "Nhamatanda", "Mutare"),
        counts=counts(300, 400, 450, 160, 80, 350, 500, 120, 400, 240),
        noise=1.0,
        hours=84,
        start=datetime(2019, 3, 15, 0, 0, tzinfo=UTC),
    ),
    Event(
        id="synthetic_wildfire_2018",
        name="Synthetic Wildfire",
        year=2018,
        kind="wildfire",
        countries=("US",),
        bbox=(38.5, -122.5, 40.5, -120.5),
        lockbox=True,
        hazard="fire",
        cities=("Paradise", "Chico", "Oroville"),
        counts={},
        noise=0.9,
        hours=48,
        start=datetime(2018, 11, 8, 0, 0, tzinfo=UTC),
    ),
)
EVENT_BY_ID = {e.id: e for e in EVENTS}
LOEO_EVENTS = tuple(e for e in EVENTS if not e.lockbox)

CITY_COORDS = {
    "Houston": (29.7604, -95.3698),
    "Pasadena": (29.6911, -95.2091),
    "Baytown": (29.7355, -94.9774),
    "Pearland": (29.5636, -95.2860),
    "League City": (29.5075, -95.0950),
    "Dickinson": (29.4608, -95.0513),
    "Friendswood": (29.5294, -95.2010),
    "Galveston": (29.3013, -94.7977),
    "Beaumont": (30.0802, -94.1266),
    "Port Arthur": (29.8850, -93.9399),
    "Rockport": (28.0206, -97.0544),
    "Victoria": (28.8053, -97.0036),
    "Conroe": (30.3119, -95.4561),
    "Katy": (29.7858, -95.8245),
}
STREETS = (
    "Elm St",
    "Oak Ave",
    "Main St",
    "Pine Rd",
    "Cedar Ln",
    "Bayou Dr",
    "Market St",
    "5th St",
    "Lakeview Dr",
    "Harbor Blvd",
    "Mill Rd",
    "Park Pl",
)


@dataclass(frozen=True)
class Template:
    text: str
    needs: tuple[str, ...]
    urgency: str
    people: int | str | None  # an int, "n" for the {n} slot, or None
    summary: str


T = Template
TEMPLATES: dict[str, tuple[Template, ...]] = {
    "requests_or_urgent_needs": (
        T(
            "Need rescue at {street} in {city}, water is up to the second floor. {n} people including kids",
            ("rescue",),
            "high",
            "n",
            "{n} people, children among them, need rescue from rising water at {street}, {city}.",
        ),
        T(
            "Please send a boat to {street}, {city}. Elderly couple trapped, call [phone]",
            ("rescue", "transport"),
            "high",
            2,
            "An elderly couple is trapped at {street}, {city} and needs a boat.",
        ),
        T(
            "We need drinking water and baby formula at the shelter on {street}, {city}",
            ("water", "food"),
            "medium",
            None,
            "The shelter on {street}, {city} needs drinking water and baby formula.",
        ),
        T(
            "Stuck on the roof at {street} {city}, {n} of us, please help",
            ("rescue",),
            "high",
            "n",
            "{n} people are stuck on a roof at {street}, {city}.",
        ),
        T(
            "My dad in {city} needs insulin urgently and the roads are closed",
            ("medical",),
            "high",
            1,
            "A man in {city} urgently needs insulin and the roads are closed.",
        ),
        T(
            "Any boats near {street}? Family of {n} trapped in the attic in {city}",
            ("rescue",),
            "high",
            "n",
            "A family of {n} is trapped in an attic near {street}, {city}.",
        ),
        T(
            "Oxygen running low for my mother at {street}, {city}, power is out. Please help [phone]",
            ("medical", "power"),
            "high",
            1,
            "A woman on oxygen at {street}, {city} is running low and the power is out.",
        ),
    ),
    "injured_or_dead_people": (
        T(
            "{n} people injured after a wall collapsed on {street} in {city}",
            ("medical",),
            "high",
            "n",
            "{n} people were injured when a wall collapsed on {street}, {city}.",
        ),
        T(
            "Officials confirm {n} deaths in {city} after the {hazard}",
            (),
            "medium",
            "n",
            "Officials report {n} deaths in {city}.",
        ),
        T(
            "My neighbor was hurt by falling debris on {street}, ambulances cannot reach {city}",
            ("medical", "transport"),
            "high",
            1,
            "A person hurt by debris on {street}, {city} cannot be reached by ambulance.",
        ),
    ),
    "missing_or_found_people": (
        T(
            "Looking for my brother, last seen near {street} in {city}. Please share",
            ("missing_person",),
            "high",
            1,
            "A man last seen near {street}, {city} is missing.",
        ),
        T(
            "Missing: 72-year-old woman from {city}, contact [phone]",
            ("missing_person",),
            "high",
            1,
            "A 72-year-old woman from {city} is missing.",
        ),
        T(
            "Found a boy, about 8, at the {city} shelter. Looking for his parents",
            ("missing_person",),
            "medium",
            1,
            "A boy of about 8 at the {city} shelter is looking for his parents.",
        ),
    ),
    "caution_and_advice": (
        T(
            "Do not drive through flooded roads in {city}. Turn around",
            (),
            "low",
            None,
            "Drivers in {city} are warned not to cross flooded roads.",
        ),
        T(
            "Boil water notice issued for {city} until further notice",
            ("water",),
            "low",
            None,
            "{city} is under a boil water notice.",
        ),
        T(
            "Stay indoors in {city}, more {hazard} warnings tonight",
            (),
            "low",
            None,
            "Residents of {city} are told to stay indoors.",
        ),
    ),
    "displaced_people_and_evacuations": (
        T(
            "Mandatory evacuation ordered for {city} south of {street}",
            ("evacuation",),
            "medium",
            None,
            "An evacuation is ordered for {city} south of {street}.",
        ),
        T(
            "Families from {city} moved to the convention center shelter",
            ("shelter",),
            "low",
            None,
            "Families from {city} were moved to a shelter.",
        ),
        T(
            "Hundreds of people sleeping in shelters across {city} tonight",
            ("shelter",),
            "low",
            None,
            "Many people are sleeping in shelters across {city}.",
        ),
    ),
    "infrastructure_and_utility_damage": (
        T(
            "Power out across {city}, thousands without electricity",
            ("power",),
            "low",
            None,
            "The power is out across {city}.",
        ),
        T(
            "The bridge on {street} in {city} washed out",
            ("transport",),
            "medium",
            None,
            "A bridge on {street}, {city} washed out.",
        ),
        T(
            "{city} water plant offline after the {hazard}",
            ("water",),
            "medium",
            None,
            "The {city} water plant is offline.",
        ),
    ),
    "not_humanitarian": (
        T("Watching the game tonight, anyone else?", (), "low", None, "A message about a game."),
        T("This weather is wild lol", (), "low", None, "A comment about the weather."),
        T("New episode drops Friday, cannot wait", (), "low", None, "A message about a TV show."),
    ),
    "other_relevant_information": (
        T(
            "Radar shows another band moving into {city} tonight",
            (),
            "low",
            None,
            "More bad weather is expected in {city}.",
        ),
        T("Schools in {city} closed until Monday", (), "low", None, "Schools in {city} are closed."),
        T("Live updates on the {hazard} from {city}", (), "low", None, "Live coverage from {city}."),
    ),
    "rescue_volunteering_or_donation_effort": (
        T(
            "Volunteers with boats meeting at {street} in {city} at 7 AM",
            ("rescue",),
            "low",
            None,
            "Volunteers with boats are gathering at {street}, {city}.",
        ),
        T(
            "Donate to the {city} food bank, they need help",
            ("food",),
            "low",
            None,
            "The {city} food bank asks for donations.",
        ),
        T(
            "Our church in {city} is collecting blankets and diapers",
            ("shelter",),
            "low",
            None,
            "A church in {city} is collecting supplies.",
        ),
    ),
    "sympathy_and_support": (
        T("Praying for everyone in {city} tonight", (), "low", None, "A message of support for {city}."),
        T("Stay safe {city}, we are with you", (), "low", None, "A message of support for {city}."),
        T("Heartbreaking images from {city}. Sending love", (), "low", None, "A message of support for {city}."),
    ),
}

KEYWORDS = {
    "help",
    "rescue",
    "trapped",
    "stuck",
    "need",
    "urgent",
    "injured",
    "hurt",
    "dead",
    "deaths",
    "missing",
    "please",
    "sos",
    "emergency",
}


@dataclass
class Message:
    event: str
    label: str
    text: str
    city: str
    street: str | None
    template: Template
    n: int | None
    ms: int = 0
    tweet_id: str = ""
    t: float = 0.0
    split: str = "train"
    head: list[float] = field(default_factory=list)
    probs: list[float] = field(default_factory=list)
    s0: float = 0.0
    s1: float = 0.0

    @property
    def is_p0(self) -> bool:
        return self.label in P0

    @property
    def is_request(self) -> bool:
        return self.label == REQUESTS

    @property
    def top_class(self) -> str:
        return CLASSES[max(range(len(CLASSES)), key=lambda i: self.probs[i])]

    @property
    def location(self) -> str:
        return f"{self.street}, {self.city}" if self.street else self.city

    def people(self) -> int | None:
        p = self.template.people
        return self.n if p == "n" else p  # type: ignore[return-value]

    def summary(self) -> str:
        return self.template.summary.format(
            n=self.n, street=self.street, city=self.city, hazard=EVENT_BY_ID[self.event].hazard
        )


# --------------------------------------------------------------------------------- the model


@dataclass
class Model:
    protos: dict[str, list[float]]
    coef: list[list[float]]  # 10 x HEAD_DIM (the rest of the 384 weights are zero)
    intercept: list[float]
    mean: list[float]
    scale: list[float]

    def score(self, head: list[float]) -> list[float]:
        x = [(v - m) / s for v, m, s in zip(head, self.mean, self.scale, strict=True)]
        logits = [
            sum(w * xi for w, xi in zip(row, x, strict=True)) + b
            for row, b in zip(self.coef, self.intercept, strict=True)
        ]
        return softmax(logits)


def make_model(rng: random.Random) -> Model:
    shared_p0 = unit([rng.gauss(0, 1) for _ in range(HEAD_DIM)])
    near_p0 = {"rescue_volunteering_or_donation_effort": 0.45, "displaced_people_and_evacuations": 0.3}
    protos = {}
    for c in CLASSES:
        own = unit([rng.gauss(0, 1) for _ in range(HEAD_DIM)])
        mix = 0.9 if c in P0 else near_p0.get(c, 0.0)
        protos[c] = unit([a + mix * b for a, b in zip(own, shared_p0, strict=True)])
    mean = [r6(rng.gauss(0, 0.01)) for _ in range(HEAD_DIM)]
    scale = [r6(rng.uniform(0.8, 1.2)) for _ in range(HEAD_DIM)]
    coef = [[r6(W_SCALE * v * s) for v, s in zip(protos[c], scale, strict=True)] for c in CLASSES]
    priors = {c: 1.0 for c in CLASSES} | {
        "not_humanitarian": 1.6,
        "other_relevant_information": 1.8,
        "missing_or_found_people": 0.6,
        "injured_or_dead_people": 0.8,
    }
    intercept = [r6(0.8 * math.log(priors[c])) for c in CLASSES]
    return Model(protos=protos, coef=coef, intercept=intercept, mean=mean, scale=scale)


def embed(rng: random.Random, model: Model, label: str, noise: float) -> list[float]:
    strength = rng.uniform(*PROTO_STRENGTH)
    raw = [strength * p + noise * rng.gauss(0, 1) / math.sqrt(HEAD_DIM) * NOISE_GAIN for p in model.protos[label]]
    return [r6(v) for v in unit(raw)]


def apply_scores(model: Model, m: Message) -> None:
    probs = model.score(m.head)
    m.probs = probs
    # Scores are stored with 6 decimals; the floor keeps every threshold positive.
    m.s0 = max(r6(sum(p for c, p in zip(CLASSES, probs, strict=True) if c in P0)), 1e-6)
    m.s1 = min(max(r6(probs[CLASSES.index(REQUESTS)]), 1e-6), m.s0)


# ------------------------------------------------------------------------------ messages


def fill(rng: random.Random, event: Event, label: str) -> Message:
    template = rng.choice(TEMPLATES[label])
    city = rng.choice(event.cities)
    street = rng.choice(STREETS) if "{street}" in template.text else None
    n = rng.choice((2, 3, 4, 5, 6, 7)) if "{n}" in template.text else None
    text = template.text.format(city=city, street=street, n=n, hazard=event.hazard)
    return Message(event=event.id, label=label, text=text, city=city, street=street, template=template, n=n)


def arrival_offsets(rng: random.Random, n: int, hours: float) -> list[float]:
    """Seconds after the event start: an early burst, a main peak and a background."""
    out = []
    for _ in range(n):
        u = rng.random()
        if u < 0.35:
            h = rng.uniform(0, 6)
        elif u < 0.8:
            h = min(max(rng.gauss(0.4 * hours, 0.1 * hours), 0.0), hours)
        else:
            h = rng.uniform(0, hours)
        out.append(h * 3600)
    return sorted(out)


def make_event_messages(rng: random.Random, model: Model, event: Event) -> list[Message]:
    labels = [c for c in CLASSES for _ in range(event.counts.get(c, 0))]
    rng.shuffle(labels)
    offsets = arrival_offsets(rng, len(labels), event.hours)
    start_ms = int(event.start.timestamp() * 1000)
    messages = []
    for label, off in zip(labels, offsets, strict=True):
        m = fill(rng, event, label)
        ms = start_ms + int(off * 1000)
        m.tweet_id = str(((ms - TWITTER_EPOCH_MS) << 22) | rng.getrandbits(22))
        m.head = embed(rng, model, label, event.noise)
        apply_scores(model, m)
        messages.append(m)
    messages.sort(key=lambda m: int(m.tweet_id))
    first_ms = (int(messages[0].tweet_id) >> 22) + TWITTER_EPOCH_MS
    for m in messages:
        m.ms = (int(m.tweet_id) >> 22) + TWITTER_EPOCH_MS
        m.t = (m.ms - first_ms) / 1000
    # Stratified 70/10/20 split per class.
    for c in CLASSES:
        idx = [i for i, m in enumerate(messages) if m.label == c]
        rng.shuffle(idx)
        n_train = int(len(idx) * 0.7 + 0.5)
        n_dev = int(len(idx) * 0.1 + 0.5)
        for j, i in enumerate(idx):
            messages[i].split = "train" if j < n_train else "dev" if j < n_train + n_dev else "test"
    return messages


# --------------------------------------------------------------------------- calibration


@dataclass
class Entry:
    score: str
    alpha: float
    n: int
    k: int | None
    tau: float | None
    ucb: float | None
    reason: str | None
    read_share: float | None

    @property
    def certifiable(self) -> bool:
        return self.tau is not None

    def to_json(self) -> dict[str, Any]:
        return {
            "score": self.score,
            "alpha": self.alpha,
            "delta": DELTA_SCORE,
            "n": self.n,
            "k": self.k,
            "tau": self.tau,
            "ucb": None if self.ucb is None else r6(self.ucb),
            "certifiable": self.certifiable,
            "reason": self.reason,
            "read_share": None if self.read_share is None else r6(self.read_share),
        }


def scan(score: str, alpha: float, positives: list[float], everything: list[float]) -> Entry:
    """Largest tau whose Clopper-Pearson upper bound on the miss rate stays at or below alpha."""
    n = len(positives)
    noun = "P0" if score == "s0" else "requests"
    if n == 0:
        return Entry(score, alpha, 0, None, None, None, f"No {noun} messages in the calibration set.", None)
    k_star = -1
    for k in range(n):
        if cp_upper(k, n, DELTA_SCORE) <= alpha:
            k_star = k
        else:
            break
    if k_star < 0:
        u0 = cp_upper(0, n, DELTA_SCORE)
        return Entry(
            score,
            alpha,
            n,
            None,
            None,
            None,
            f"Only {n} {noun} messages in the calibration set: even with no misses the "
            f"{1 - DELTA_SCORE:.1%} upper bound on the miss rate is {u0:.1%}, above {alpha:.0%}.",
            None,
        )
    tau = sorted(positives)[k_star]
    k = sum(1 for s in positives if s < tau)
    ucb = cp_upper(k, n, DELTA_SCORE)
    read = sum(1 for s in everything if s >= tau) / len(everything)
    return Entry(score, alpha, n, k, tau, ucb, None, read)


@dataclass
class Calibration:
    model_id: str
    calibrated_on: list[str]
    messages: list[Message]
    entries: dict[tuple[str, float], Entry]

    def tau(self, score: str, alpha: float) -> float | None:
        return self.entries[(score, alpha)].tau

    def gate(self, s0: float, s1: float, alpha: float) -> float:
        g = 0.0
        tau0, tau1 = self.tau("s0", alpha), self.tau("s1", alpha)
        if tau0 is not None:
            g = max(g, s0 / tau0)
        if tau1 is not None:
            g = max(g, s1 / tau1)
        return g

    def selectable(self, alpha: float) -> bool:
        return self.tau("s0", alpha) is not None or self.tau("s1", alpha) is not None


def calibrate(model_id: str, held_out: str, by_event: dict[str, list[Message]]) -> Calibration:
    on = [e.id for e in LOEO_EVENTS if e.id != held_out]
    dev = [m for e in on for m in by_event[e] if m.split == "dev"]
    entries = {}
    for alpha in ALPHAS:
        entries[("s0", alpha)] = scan("s0", alpha, [m.s0 for m in dev if m.is_p0], [m.s0 for m in dev])
        entries[("s1", alpha)] = scan("s1", alpha, [m.s1 for m in dev if m.is_request], [m.s1 for m in dev])
    return Calibration(model_id, on, dev, entries)


def alpha_option(cal: Calibration, alpha: float) -> dict[str, Any]:
    selectable = cal.selectable(alpha)
    return {
        "alpha": alpha,
        "selectable": selectable,
        "reason": None
        if selectable
        else f"Neither guarantee can be certified at {alpha:.0%} with this calibration set.",
        "entries": [cal.entries[("s0", alpha)].to_json(), cal.entries[("s1", alpha)].to_json()],
    }


def histogram(pos: list[float], neg: list[float], bins: int = 20) -> dict[str, Any]:
    def count(values: list[float]) -> list[int]:
        out = [0] * bins
        for v in values:
            out[min(int(v * bins), bins - 1)] += 1
        return out

    return {"bin_edges": [r6(i / bins) for i in range(bins + 1)], "positive": count(pos), "negative": count(neg)}


# ----------------------------------------------------------------------------- data files


def file_events() -> dict[str, Any]:
    return provenance() | {
        "events": [
            {
                "id": e.id,
                "name": e.name,
                "year": e.year,
                "kind": e.kind,
                "countries": list(e.countries),
                "bbox": dict(zip(("min_lat", "min_lon", "max_lat", "max_lon"), e.bbox, strict=True)),
                "lockbox": e.lockbox,
            }
            for e in EVENTS
        ]
    }


def file_model(model: Model, held_out: str) -> dict[str, Any]:
    pad = [0.0] * (EMB_DIM - HEAD_DIM)
    return provenance() | {
        "model_id": f"loeo-{held_out}",
        "version": MODEL_VERSION,
        "kind": "multinomial_logistic_regression",
        "embedding": {
            "model": "sentence-transformers/all-MiniLM-L6-v2",
            "runtime": "fixture (synthetic vectors)",
            "dim": EMB_DIM,
            "normalized": True,
        },
        "classes": list(CLASSES),
        "p0_classes": list(P0),
        "requests_class": REQUESTS,
        "coef": [row + pad for row in model.coef],
        "intercept": model.intercept,
        "scaler": {"mean": model.mean + pad, "scale": model.scale + [1.0] * (EMB_DIM - HEAD_DIM)},
        "trained_on": [e.id for e in LOEO_EVENTS if e.id != held_out],
        "held_out": held_out,
        "hyperparameters": {
            "solver": "lbfgs",
            "C": 1.0,
            "max_iter": 1000,
            "class_weight": None,
            "seed": SEED,
            "fixture_note": "Synthetic weights. Only the first 8 embedding dimensions carry weight, "
            "so golden-scores.json can be checked from embedding_head alone.",
        },
    }


def file_calibration(cal: Calibration) -> dict[str, Any]:
    s0_pos = [m.s0 for m in cal.messages if m.is_p0]
    s0_neg = [m.s0 for m in cal.messages if not m.is_p0]
    s1_pos = [m.s1 for m in cal.messages if m.is_request]
    s1_neg = [m.s1 for m in cal.messages if not m.is_request]
    return provenance() | {
        "model_id": cal.model_id,
        "version": CALIBRATION_VERSION,
        "delta": DELTA,
        "alphas": list(ALPHAS),
        "calibrated_on": cal.calibrated_on,
        "n_calibration": len(cal.messages),
        "entries": [cal.entries[(s, a)].to_json() for a in ALPHAS for s in ("s0", "s1")],
        "histograms": {"s0": histogram(s0_pos, s0_neg), "s1": histogram(s1_pos, s1_neg)},
    }


def file_replay(event: Event, messages: list[Message]) -> dict[str, Any]:
    return provenance() | {
        "event": event.id,
        "event_name": event.name,
        "model_id": f"loeo-{event.id}",
        "start_at": iso_ms(messages[0].ms),
        "messages": [
            {"id": m.tweet_id, "text": m.text, "t": m.t, "label": m.label, "is_p0": m.is_p0, "split": m.split}
            for m in messages
        ],
    }


def file_stats(event: Event, messages: list[Message]) -> dict[str, Any]:
    first, last = messages[0].ms, messages[-1].ms
    hour0 = first - first % 3_600_000
    n_hours = (last - hour0) // 3_600_000 + 1
    per_hour, per_hour_p0 = [0] * n_hours, [0] * n_hours
    for m in messages:
        h = (m.ms - hour0) // 3_600_000
        per_hour[h] += 1
        per_hour_p0[h] += m.is_p0
    per_class = {c: sum(1 for m in messages if m.label == c) for c in CLASSES}
    n_p0 = sum(per_class[c] for c in P0)
    return provenance() | {
        "event": event.id,
        "event_name": event.name,
        "start_at": iso_ms(first),
        "end_at": iso_ms(last),
        "n_labeled": len(messages),
        "n_p0": n_p0,
        "share_p0": r6(n_p0 / len(messages)),
        "per_class": per_class,
        "hour_labels": [iso_ms(hour0 + i * 3_600_000) for i in range(n_hours)],
        "per_hour": per_hour,
        "per_hour_p0": per_hour_p0,
        "p0_t": [m.t for m in messages if m.is_p0],
    }


def file_hero(rng: random.Random, event: Event, messages: list[Message], cal: Calibration) -> dict[str, Any]:
    alpha = 0.05
    sample = sorted(rng.sample(messages, 160), key=lambda m: m.t)
    rows = []
    for m in sample:
        g = cal.gate(m.s0, m.s1, alpha)
        passed = g >= 1
        rows.append(
            {
                "id": m.tweet_id,
                "text": m.text,
                "s0": m.s0,
                "s1": m.s1,
                "g": store_g(g, passed),
                "passed": passed,
                "is_p0": m.is_p0,
                "label": m.label,
                "t": m.t,
            }
        )
    return provenance() | {
        "event": event.id,
        "event_name": event.name,
        "model_id": cal.model_id,
        "alpha": alpha,
        "tau0": cal.tau("s0", alpha),
        "tau1": cal.tau("s1", alpha),
        "messages": rows,
    }


def file_golden(messages: list[Message]) -> dict[str, Any]:
    picks = [m for m in messages if m.split == "test"][:24]
    return provenance() | {
        "model_id": HERO_MODEL,
        "model_version": MODEL_VERSION,
        "tolerance": 1e-5,
        "messages": [
            {
                "id": m.tweet_id,
                "text": m.text,
                "s0": m.s0,
                "s1": m.s1,
                "probs": [r8(p) for p in m.probs],
                "embedding_head": m.head,
            }
            for m in picks
        ],
    }


def file_phone_cases() -> dict[str, Any]:
    cases = [
        ("Call 0812-3456-7890 now", "Call [phone] now", "Indonesian mobile number with hyphens."),
        (
            "Stuck on the roof, call (713) 555-0123",
            "Stuck on the roof, call [phone]",
            "US number with the area code in parentheses.",
        ),
        (
            "Text +1-281-555-0147 if you see her",
            "Text [phone] if you see her",
            "International format with a leading plus.",
        ),
        ("My number is 08123456789.", "My number is [phone].", "No separators; the full stop after it stays."),
        (
            "Reach us at +62 812 3456 7890 or 021-555-0199",
            "Reach us at [phone] or [phone]",
            "Spaces inside a number, and two numbers in one message.",
        ),
        ("Call 713.555.0188 for a boat", "Call [phone] for a boat", "Dots as separators."),
        ("Chat on wa.me/6281234567890 please", "Chat on wa.me/[phone] please", "A number inside a link is masked too."),
        ("Help\n0812-3456-7890\nthank you", "Help\n[phone]\nthank you", "Line breaks are not separators."),
        (
            "Call 0812 3456 7890 0813 1111 2222",
            "Call [phone]",
            "Numbers separated only by spaces merge into one masked run: masking too much is safer than leaking.",
        ),
        (
            "Tolong, banjir setinggi dada di Jl. Melati 12, hubungi 0857 1234 5678",
            "Tolong, banjir setinggi dada di Jl. Melati 12, hubungi [phone]",
            "A house number before a comma stays.",
        ),
        (
            "Call (021) 5550199 or 555-0123",
            "Call [phone] or 555-0123",
            "A 7-digit local number has fewer than 9 digits, so it stays.",
        ),
        (
            "1000 homes without power in zip 77002",
            "1000 homes without power in zip 77002",
            "Counts and zip codes have fewer than 9 digits.",
        ),
        (
            "Rain since 08/27/2017, shelter opens at 10:30",
            "Rain since 08/27/2017, shelter opens at 10:30",
            "Slashes and colons are not separators, so dates and times stay.",
        ),
        (
            "Category 4 hurricane, 130 mph winds, 30,000 evacuated",
            "Category 4 hurricane, 130 mph winds, 30,000 evacuated",
            "Commas are not separators; no run reaches 9 digits.",
        ),
        (
            "Flood season 2017-2018 was the worst",
            "Flood season 2017-2018 was the worst",
            "8 digits: a year range stays.",
        ),
        (
            "Ref AB123456789 and 123456789xyz",
            "Ref AB123456789 and 123456789xyz",
            "Digits joined to letters are part of a code.",
        ),
        ("Already masked: [phone]", "Already masked: [phone]", "Masking is idempotent."),
        (
            "SOS at 18.4655 -66.1057, roof collapsed",
            "SOS at 18.4655 -66.1057, roof collapsed",
            "Decimal coordinates are a place, not a phone number.",
        ),
        (
            "Pin: -6.2088 106.8456 near the river",
            "Pin: -6.2088 106.8456 near the river",
            "A negative latitude and a three-digit longitude are coordinates too.",
        ),
        (
            "Stranded at (29.7604 -95.3698)",
            "Stranded at (29.7604 -95.3698)",
            "Coordinates in parentheses stay.",
        ),
        (
            "Call 713.555.0188 or go to 29.7604 -95.3698",
            "Call [phone] or go to 29.7604 -95.3698",
            "A number with dots between digit groups is still a phone number; the coordinates after it stay.",
        ),
        (
            "Water at 18.465 -66.105 now",
            "Water at [phone] now",
            "Coordinates need at least 4 decimals; with fewer the run is masked, which is safer than leaking a number.",
        ),
        (
            "Ref 812.34567 12.34567",
            "Ref [phone]",
            "A whole part above 180 is not a coordinate.",
        ),
        (
            "Telp 021.5551234 atau 0812-3456-7890",
            "Telp [phone] atau [phone]",
            "One decimal on its own is a phone number written with a dot, not a coordinate pair.",
        ),
        (
            "WA 62.81234567890",
            "WA [phone]",
            "A country code and a dot do not make a coordinate.",
        ),
        (
            "Kantor 021.2934 5678.1234",
            "Kantor [phone]",
            "A whole part with a leading zero is a phone prefix, not a degree.",
        ),
        (
            "Help near 0.1807 -78.4678 in Quito",
            "Help near 0.1807 -78.4678 in Quito",
            "A latitude of 0 degrees is still a coordinate.",
        ),
    ]
    for given, want, _ in cases:
        assert mask_phones(given) == want, (given, mask_phones(given), want)
    return provenance() | {"mask": "[phone]", "cases": [{"input": i, "expected": e, "why": w} for i, e, w in cases]}


PHONE_CANDIDATE = re.compile(r"\+?\(?[0-9][0-9 ().\-]*[0-9]")


def mask_phones(text: str) -> str:
    """Reference implementation of the rule in data/phone-mask-cases.schema.json."""
    out, last = [], 0
    for m in PHONE_CANDIDATE.finditer(text):
        before = text[m.start() - 1] if m.start() > 0 else ""
        after = text[m.end()] if m.end() < len(text) else ""
        digits = sum(ch.isdigit() for ch in m.group())
        if digits >= 9 and not _wordish(before) and not _wordish(after) and not _is_coordinates(m.group()):
            out.append(text[last : m.start()])
            out.append("[phone]")
            last = m.end()
    out.append(text[last:])
    return "".join(out)


def _wordish(ch: str) -> bool:
    return ch != "" and (ch.isascii() and (ch.isalnum() or ch == "_"))


def _is_coordinates(candidate: str) -> bool:
    parts = [p for p in re.split(r"[ ()\-]", candidate) if p]
    return len(parts) == 2 and all(
        re.fullmatch(r"[0-9]{1,3}\.[0-9]{4,}", p)
        and (p.split(".")[0] == "0" or not p.startswith("0"))
        and int(p.split(".")[0]) <= 180
        for p in parts
    )


# ------------------------------------------------------------------- leave-one-event-out


def keyword_pass(text: str) -> bool:
    return any(w in KEYWORDS for w in re.findall(r"[a-z]+", text.lower()))


def method_decisions(rng: random.Random, cal: Calibration, msgs: list[Message]) -> dict[str, Any]:
    out: dict[str, Any] = {
        "keyword": [keyword_pass(m.text) for m in msgs],
        "threshold_0_5": [m.s0 >= 0.5 for m in msgs],
    }
    for alpha in ALPHAS:
        gate = [cal.gate(m.s0, m.s1, alpha) for m in msgs]
        passed = [g >= 1 for g in gate]
        promoted = []
        for m, g, p in zip(msgs, gate, passed, strict=True):
            in_band = not p and g >= DOUBT_BAND
            promoted.append(in_band and rng.random() < (0.7 if m.is_p0 else 0.1))
        out[("siaga", alpha)] = passed
        out[("siaga_llm", alpha)] = [p or q for p, q in zip(passed, promoted, strict=True)]
    return out


def rate_block(n_messages: int, n_pos: int, n_missed: int, n_read: int) -> dict[str, Any]:
    if n_pos == 0:
        fnr = low = high = None
    else:
        low, high = cp_interval(n_missed, n_pos)
        fnr, low, high = r6(n_missed / n_pos), r6(low), r6(high)
    return {
        "n_messages": n_messages,
        "n_positive": n_pos,
        "n_missed": n_missed,
        "fnr": fnr,
        "fnr_ci_low": low,
        "fnr_ci_high": high,
        "read_share": r6(n_read / n_messages),
    }


def file_loeo(rng: random.Random, by_event: dict[str, list[Message]], cals: dict[str, Calibration]) -> dict[str, Any]:
    decisions = {e.id: method_decisions(rng, cals[e.id], by_event[e.id]) for e in LOEO_EVENTS}
    targets: dict[str, Callable[[Message], bool]] = {"p0": lambda m: m.is_p0, "requests": lambda m: m.is_request}
    methods: list[tuple[str, str, float | None]] = (
        [
            ("keyword", "B1 keyword rules", None),
            ("threshold_0_5", "B3 classifier, threshold 0.5", None),
        ]
        + [("siaga", "B4 Siaga", a) for a in ALPHAS]
        + [("siaga_llm", "B4 Siaga + LLM promotion", a) for a in ALPHAS]
    )
    results = []
    for target, is_pos in targets.items():
        for method, label, alpha in methods:
            key = method if alpha is None else (method, alpha)
            per_event = []
            for e in LOEO_EVENTS:
                if alpha is not None and not cals[e.id].selectable(alpha):
                    continue  # the dial refuses this alpha for this event, so there is no run to score
                msgs, passed = by_event[e.id], decisions[e.id][key]
                pos = [p for m, p in zip(msgs, passed, strict=True) if is_pos(m)]
                block = rate_block(len(msgs), len(pos), sum(1 for p in pos if not p), sum(passed))
                per_event.append({"event": e.id} | block)
            pooled = rate_block(
                sum(r["n_messages"] for r in per_event),
                sum(r["n_positive"] for r in per_event),
                sum(r["n_missed"] for r in per_event),
                sum(round(r["read_share"] * r["n_messages"]) for r in per_event),
            )
            violations = (
                None if alpha is None else sum(1 for r in per_event if r["fnr"] is not None and r["fnr"] > alpha)
            )
            results.append(
                {"method": method, "label": label, "alpha": alpha, "target": target}
                | {k: pooled[k] for k in ("fnr", "fnr_ci_low", "fnr_ci_high", "read_share")}
                | {"n_events": len(per_event)}
                | {k: pooled[k] for k in ("n_messages", "n_positive", "n_missed")}
                | {"violations": violations, "per_event": per_event}
            )
    # B2 is run on a 500-message sample through the LLM, so it has no per-event rows.
    pool = [m for e in LOEO_EVENTS for m in by_event[e.id]]
    sample = rng.sample(pool, 500)
    flagged = [rng.random() < (0.88 if m.is_p0 else 0.07) for m in sample]
    for target, is_pos in targets.items():
        pos = [f for m, f in zip(sample, flagged, strict=True) if is_pos(m)]
        block = rate_block(500, len(pos), sum(1 for f in pos if not f), sum(flagged))
        results.append(
            {"method": "llm_only", "label": "B2 LLM only (500-message sample)", "alpha": None, "target": target}
            | {k: block[k] for k in ("fnr", "fnr_ci_low", "fnr_ci_high", "read_share")}
            | {"n_events": len(LOEO_EVENTS)}
            | {k: block[k] for k in ("n_messages", "n_positive", "n_missed")}
            | {"violations": None, "per_event": []}
        )
    lockbox = next(e.id for e in EVENTS if e.lockbox)
    return provenance() | {
        "preregistration_commit": COMMIT,
        "delta": DELTA,
        "alphas": list(ALPHAS),
        "lockbox_event": lockbox,
        "events": [e.id for e in LOEO_EVENTS],
        "results": results,
    }


def file_loadtest() -> dict[str, Any]:
    return provenance() | {
        "scenario": "steady",
        "description": "Fixture: steady load against a local server (synthetic numbers).",
        "target": "local",
        "endpoint": "POST /v1/messages",
        "llm": "off",
        "tool": {"name": "oha", "version": "fixture"},
        "duration_s": 60,
        "requested_rps": 200,
        "rps": 198.4,
        "p50_ms": 4.1,
        "p95_ms": 9.8,
        "p99_ms": 17.5,
        "n_requests": 11904,
        "n_errors": 0,
        "error_rate": 0.0,
        "messages_sent": 11904,
        "decisions_stored": 11904,
        "lost": 0,
        "queue_depth_max": 37,
        "drain_s": 1.2,
        "machine": {"cpu": "Fixture CPU", "vcpus": 4, "ram_gb": 8, "os": "Linux", "provider": None},
    }


# ------------------------------------------------------------------------ the mock run


@dataclass
class CardState:
    msg: Message
    id: str
    received_ms: int
    decided_ms: int
    latency_ms: float
    g: float
    passed: bool
    audit: bool
    promoted: bool = False
    extraction: dict[str, Any] | None = None
    incident_id: str | None = None
    actions: list[dict[str, Any]] = field(default_factory=list)

    @property
    def distress(self) -> dict[str, str]:
        """The optional distress_word field: present only when the text holds one."""
        found = DISTRESS.search(self.msg.text)
        return {"distress_word": found.group(0).lower()} if found else {}

    def card(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "text": self.msg.text,
            "t": self.msg.t,
            "received_at": iso_ms(self.received_ms),
            "s0": self.msg.s0,
            "s1": self.msg.s1,
            "g": store_g(self.g, self.passed),
            "passed": self.passed,
            "promoted": self.promoted,
            "class": self.msg.top_class,
            "origin": "replay",
            "audit": self.audit,
            "extraction": self.extraction,
            "incident_id": self.incident_id,
            "action": self.actions[-1] if self.actions else None,
        } | self.distress

    @property
    def in_queue(self) -> bool:
        return self.passed or self.promoted or bool(self.distress) or bool(self.actions)

    @property
    def priority(self) -> float:
        """How urgent the card is: s0, raised to 0.5 by the LLM's word. A word of distress would raise
        what a person sent; every card here is a replayed post."""
        called_high = self.extraction is not None and self.extraction["urgency"] == "high"
        return max(self.msg.s0, LIKELY_URGENT if self.promoted or called_high else 0.0)

    @property
    def queue_order(self) -> tuple[bool, float, int]:
        """Requests for help first, then the most urgent, then the oldest, as the server and the console order them."""
        return (self.msg.s1 < LIKELY_URGENT, -self.priority, self.received_ms)

    @property
    def open_urgent(self) -> bool:
        return self.in_queue and self.priority >= LIKELY_URGENT and not self.actions


class MockRun:
    """Plays the first messages of the hero event through a simulated pipeline."""

    def __init__(self, rng: random.Random, cal: Calibration, messages: list[Message]) -> None:
        self.rng, self.cal, self.messages = rng, cal, messages
        self.start_ms = int(RECORDED_AT.timestamp() * 1000)
        self.run_id = uuid7(self.start_ms - 50, 1)
        self.alpha = 0.05
        self.lines: list[tuple[int, str, dict[str, Any]]] = []
        self.cards: list[CardState] = []
        self.incidents: dict[str, dict[str, Any]] = {}
        self.drafts: list[dict[str, Any]] = []
        self.seq = 100
        self.llm_down = False
        self.quota_left = 20
        self.final_progress = 0.0

    # ids and events ------------------------------------------------------------------
    def uid(self, ms: int) -> str:
        self.seq += 1
        return uuid7(ms, self.seq)

    def emit(self, at_ms: int, event: str, data: dict[str, Any]) -> None:
        self.lines.append((at_ms, event, data))

    def llm_state(self) -> dict[str, Any]:
        resets = (RECORDED_AT + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        return {
            "mode": "simulated_down" if self.llm_down else "on",
            "breaker": "open" if self.llm_down else "closed",
            "reason": "simulated" if self.llm_down else None,
            "quota_left": self.quota_left,
            "resets_at": iso(resets),
        }

    def receipt(self, c: CardState) -> dict[str, Any]:
        return {
            "model_id": self.cal.model_id,
            "model_version": MODEL_VERSION,
            "calibration_version": CALIBRATION_VERSION,
            "alpha": self.alpha,
            "tau0": self.cal.tau("s0", self.alpha),
            "tau1": self.cal.tau("s1", self.alpha),
            "s0": c.msg.s0,
            "s1": c.msg.s1,
            "g": store_g(c.g, c.passed),
            "passed": c.passed,
            "decided_at": iso_ms(c.decided_ms),
            "latency_ms": c.latency_ms,
            "audit_rate": AUDIT_RATE,
            "audit_seed": AUDIT_SEED,
        }

    def guarantee(self) -> dict[str, Any]:
        states = []
        for score, is_pos in (("s0", lambda m: m.is_p0), ("s1", lambda m: m.is_request)):
            e = self.cal.entries[(score, self.alpha)]
            pos = [c for c in self.cards if is_pos(c.msg)]
            missed = sum(1 for c in pos if not c.passed)
            n = len(pos)
            lcb = cs_lower(missed, n, DELTA_SCORE) if n else None
            states.append(
                {
                    "score": score,
                    "active": e.certifiable,
                    "alpha": self.alpha,
                    "delta": DELTA_SCORE,
                    "n": e.n,
                    "k": e.k,
                    "tau": e.tau,
                    "ucb": None if e.ucb is None else r6(e.ucb),
                    "label_source": "dataset",
                    "running_n": n,
                    "running_missed": missed,
                    "fnr_running": r6(missed / n) if n else None,
                    "fnr_lcb": None if lcb is None else r6(lcb),
                    "fnr_ucb": r6(cs_upper(missed, n, DELTA_SCORE)) if n else None,
                    "alarm": lcb is not None and lcb > self.alpha,
                }
            )
        queued = sum(1 for c in self.cards if c.in_queue)
        decided = len(self.cards)
        return {
            "alpha": self.alpha,
            "delta": DELTA,
            "guarantees": states,
            "decided": decided,
            "queued": queued,
            "promoted": sum(1 for c in self.cards if c.promoted),
            "audited": sum(1 for c in self.cards if c.audit and not c.in_queue),
            "read_share": r6(queued / decided) if decided else None,
            "corrections": 0,
            **self.reading(),
        }

    def reading(self) -> dict[str, Any]:
        """How many messages hold nine in ten of the urgent ones, from the top of the queue and in order of arrival."""
        urgent = [c for c in self.cards if c.msg.is_p0]
        if not urgent:
            return {}
        need = math.ceil(0.9 * len(urgent))
        queue = sorted((c for c in self.cards if c.in_queue), key=lambda c: c.queue_order)

        def read_to(order: list[Any]) -> int | None:
            places = [place for place, c in enumerate(order, 1) if c.msg.is_p0]
            return places[need - 1] if len(places) >= need else None

        return {"reading": {"from_top": read_to(queue), "in_order": read_to(self.cards)}}

    def snapshot(self) -> dict[str, Any]:
        queue = [c for c in self.cards if c.in_queue]
        queue.sort(key=lambda c: c.queue_order)
        audit = sorted((c for c in self.cards if c.audit and c not in queue), key=lambda c: -c.received_ms)
        below = [c for c in self.cards if c not in queue]
        by_class = {k: 0 for k in CLASSES}
        for c in below:
            by_class[c.msg.top_class] += 1
        return {
            "alpha": self.alpha,
            "cards": [c.card() for c in queue],
            "audit": [c.card() for c in audit],
            "summary": {"total": len(below), "by_class": by_class},
            "decided": len(self.cards),
        }

    def extraction(self, c: CardState, promoted: bool) -> dict[str, Any]:
        if self.llm_down:
            return {
                "status": "breaker",
                "needs": [],
                "location": None,
                "people": None,
                "urgency": None,
                "contact": None,
                "summary": None,
                "origin": "live",
                "model": None,
            }
        self.quota_left = max(self.quota_left - 1, 0)
        m = c.msg
        urgency = m.template.urgency if (c.passed or promoted) else "low"
        return {
            "status": "ok",
            "needs": list(m.template.needs),
            "location": m.location,
            "people": m.people(),
            "urgency": urgency,
            "contact": "[phone]" in m.text,
            "summary": m.summary(),
            "origin": "live",
            "model": LLM_MODEL,
        }

    def touch_incident(self, at_ms: int, c: CardState) -> None:
        city = c.msg.city
        inc = self.incidents.get(city)
        if inc is None:
            lat, lon = CITY_COORDS[city]
            inc = {
                "id": self.uid(self.start_ms + at_ms),
                "lat": lat,
                "lon": lon,
                "place": f"{city}, Texas",
                "cards": [],
                "first_ms": c.received_ms,
            }
            self.incidents[city] = inc
        if c not in inc["cards"]:
            inc["cards"].append(c)
        c.incident_id = inc["id"]
        self.emit(at_ms, "incident.upserted", self.incident_json(inc))

    def incident_json(self, inc: dict[str, Any]) -> dict[str, Any]:
        cards: list[CardState] = inc["cards"]
        open_urgent = sum(c.open_urgent for c in cards)
        lat, lon = inc["lat"], inc["lon"]
        return {
            "id": inc["id"],
            "lat": lat,
            "lon": lon,
            "place": inc["place"],
            "count": len(cards),
            "priority": "urgent" if open_urgent else "normal",
            "open_urgent": open_urgent,
            "message_ids": [c.id for c in cards],
            "first_at": iso_ms(inc["first_ms"]),
            "last_at": iso_ms(max(c.received_ms for c in cards)),
        }

    def act(self, at_ms: int, c: CardState, action: str, role: str | None = None, cls: str | None = None) -> None:
        applied = {
            "id": self.uid(self.start_ms + at_ms),
            "message_id": c.id,
            "action": action,
            "role": role,
            "class": cls,
            "at": iso_ms(self.start_ms + at_ms),
        }
        c.actions.append(applied)
        self.emit(at_ms, "action.applied", applied)
        if c.incident_id is not None:
            inc = next(i for i in self.incidents.values() if i["id"] == c.incident_id)
            self.emit(at_ms + 5, "incident.upserted", self.incident_json(inc))

    def draft(self, at_ms: int, inc: dict[str, Any]) -> None:
        """Simulated incident agent: reads the reports of one place, searches once, drafts one
        assignment, corrects a number no report gives and has it reviewed. Without the LLM the rules
        draft."""
        cards: list[CardState] = list(inc["cards"])
        urgent = [c for c in cards if c.open_urgent]
        by_team = {t: [c for c in urgent if set(needs) & set(c.msg.template.needs)] for t, needs in TEAMS.items()}
        team = max(by_team, key=lambda t: len(by_team[t]))
        cited = by_team[team]
        reports = [{"message_id": c.id, "found": "incident", "quote": None} for c in cards]
        numbers = " and ".join(str(cards.index(c) + 1) for c in cited)
        # Ids of their own, so a draft does not shift the ids of the messages after it.
        draft: dict[str, Any] = {
            "id": uuid7(self.start_ms + at_ms, 5000 + len(self.drafts)),
            "incident_id": inc["id"],
            "place": inc["place"],
            "status": "working",
            "author": None,
            "model": None,
            "origin": None,
            "team": None,
            "summary": None,
            "needs": [],
            "people": None,
            "reports": reports,
            "steps": [],
            "created_at": iso_ms(self.start_ms + at_ms),
            "decided_at": None,
        }
        self.drafts.append(draft)

        def step(after_ms: int, *steps: tuple[str, str], **changed: Any) -> None:
            at = iso_ms(self.start_ms + at_ms + after_ms)
            draft.update(changed)
            draft["steps"] = draft["steps"] + [{"at": at, "kind": kind, "text": text} for kind, text in steps]
            self.emit(at_ms + after_ms, "draft.updated", dict(draft))

        def quoted() -> list[dict[str, Any]]:
            ids = {c.id: c.msg.text for c in cited}
            return [r | {"quote": ids.get(r["message_id"])} for r in reports]

        read = ("read", f"Read {len(cards)} reports from {inc['place']}.")
        needs = list(dict.fromkeys(n for c in cited for n in c.msg.template.needs if n in TEAMS[team]))
        if self.llm_down:
            ask = ("report", "asks") if len(cited) == 1 else ("reports", "ask")
            words = {"missing_person": "a search for missing people", "medical": "medical help"}
            asked = " and ".join(words.get(n, n) for n in needs)
            step(
                3000,
                read,
                ("rules", "The language model is off, so rules drafted this from the urgent reports."),
                status="ready",
                author="rules",
                team=team,
                summary=f"{len(cited)} urgent {ask[0]} from {inc['place']} {ask[1]} for {asked}.",
                needs=needs,
                reports=quoted(),
            )
            return
        step(3000, read)
        street = next((c.msg.street for c in cited if c.msg.street), None)
        if street is not None:
            more = [c for c in self.cards if c not in cards and street in c.msg.text and not c.actions][:6]
            reports = reports + [{"message_id": c.id, "found": "search", "quote": None} for c in more]
            found = {0: "nothing new", 1: "1 more report"}.get(len(more), f"{len(more)} more reports")
            text = f"Searched for “{street}”: {found}. Others may have reported from the same street."
            step(4200, ("search", text), model=LLM_MODEL, origin="live", reports=reports)
        plural = "reports" if len(cited) > 1 else "report"
        name = "SAR" if team == "sar" else team
        drafted = ("draft", f"Drafted an assignment for the {name} team from {plural} {numbers}.")
        people = next((c.msg.people() for c in cited if c.msg.people() not in (None, 1)), None)
        given = people is None or any(str(people) in c.msg.text for c in cited)
        if not given:
            step(5600, drafted, ("sent_back", f"Sent back: The number {people} is in no cited report."))
        done = 5600 if given else 7000
        step(done, drafted, ("checked", "Checked: every quote, number, name and place is in the cited reports."))
        step(
            done + 1200,
            ("agreed", "Agrees: One team can do this on one trip."),
            status="ready",
            author="agent",
            model=LLM_MODEL,
            origin="live",
            place=cited[0].msg.location,
            team=team,
            summary=" ".join(c.msg.summary() for c in cited),
            needs=needs,
            people=people if given else None,
            reports=quoted(),
        )

    # the run ---------------------------------------------------------------------------
    def play(self) -> None:
        self.emit(0, "run.state", {"status": "playing", "speed": SPEED, "progress": 0.0, "agents": ON_DUTY})
        self.emit(0, "llm.state", self.llm_state())
        self.emit(0, "queue.snapshot", self.snapshot())
        self.emit(0, "guarantee.updated", self.guarantee())
        below_seen = 0
        audit_left = 2
        acted: list[str] = []
        down_at: int | None = None
        # Play until every event kind has happened: at least one LLM promotion while the LLM is
        # up, then "simulate LLM down" for the last dozen messages.
        for i, m in enumerate(self.messages):
            at = 400 + round(m.t * 1000 / SPEED)
            if down_at is None and i >= 24 and any(c.promoted for c in self.cards) and len(acted) == 3:
                down_at = i
                self.llm_down = True
                self.emit(at - 50, "llm.state", self.llm_state())
            if down_at is not None and i >= down_at + 12:
                break
            if i >= 200:
                raise SystemExit("mock run: no LLM promotion in the first 200 messages; adjust the seed")
            received = self.start_ms + at
            g = self.cal.gate(m.s0, m.s1, self.alpha)
            passed = g >= 1
            audit = False
            if not passed and not DISTRESS.search(m.text):
                below_seen += 1
                if audit_left and below_seen % 9 == 4:
                    audit, audit_left = True, audit_left - 1
            latency = r6(self.rng.uniform(2.5, 9.5))
            c = CardState(
                msg=m,
                id=self.uid(received),
                received_ms=received,
                decided_ms=received + math.ceil(latency),
                latency_ms=round(latency, 2),
                g=g,
                passed=passed,
                audit=audit,
            )
            self.cards.append(c)
            self.emit(
                at,
                "message.decided",
                {
                    "id": c.id,
                    "text": m.text,
                    "t": m.t,
                    "received_at": iso_ms(received),
                    "s0": m.s0,
                    "s1": m.s1,
                    "g": store_g(g, passed),
                    "passed": passed,
                    "class": m.top_class,
                    "origin": "replay",
                    "audit": audit,
                    "receipt": self.receipt(c),
                }
                | c.distress,
            )
            if m.city in CITY_COORDS and (m.street is not None or m.is_p0):
                self.touch_incident(at + 20, c)
            if (c.in_queue and m.s1 >= LIKELY_URGENT) or (not passed and g >= DOUBT_BAND):
                # Simulated LLM: it reads requests for help, and promotes P0 messages and other urgent
                # ones of the doubt band.
                urgent = m.is_p0 or m.template.urgency != "low"
                promoted = not passed and urgent and not self.llm_down
                ex = self.extraction(c, promoted)
                c.promoted = promoted
                c.extraction = ex
                self.emit(at + 900, "extraction.done", {"id": c.id} | ex | {"promoted": promoted})
                if (promoted or ex["urgency"] == "high") and c.incident_id is not None:
                    inc = next(v for v in self.incidents.values() if v["id"] == c.incident_id)
                    self.emit(at + 920, "incident.upserted", self.incident_json(inc))
            inc = self.incidents.get(m.city) if c.incident_id is not None else None
            drafted = inc is not None and any(d["incident_id"] == inc["id"] for d in self.drafts)
            if inc is not None and not drafted and sum(card.open_urgent for card in inc["cards"]) >= 2:
                self.draft(at + 30, inc)
            if c.in_queue and len(acted) < 3 and i >= 6:
                kind = ("acknowledge", "assign", "wrong_class")[len(acted)]
                if kind == "wrong_class" and m.is_p0:
                    pass
                else:
                    acted.append(kind)
                    role = "sar" if kind == "assign" else None
                    cls = m.label if kind == "wrong_class" else None
                    self.act(at + 2500, c, kind, role, cls)
            if (i + 1) % 6 == 0:
                self.emit(at + 950, "guarantee.updated", self.guarantee())
        self.final_progress = len(self.cards) / len(self.messages)
        end = max(at for at, _, _ in self.lines) + 1000
        progress = r6(self.final_progress)
        self.emit(end, "run.state", {"status": "paused", "speed": SPEED, "progress": progress, "agents": ON_DUTY})
        self.emit(end, "guarantee.updated", self.guarantee())
        self.snapshot_05 = self.snapshot()
        # The dispatcher moves the dial to 10%: unactioned cards are re-gated from stored scores.
        self.alpha = 0.1
        for c in self.cards:
            c.g = self.cal.gate(c.msg.s0, c.msg.s1, self.alpha)
            c.passed = c.g >= 1
        self.emit(end + 600, "queue.snapshot", self.snapshot())
        self.emit(end + 600, "guarantee.updated", self.guarantee())
        self.emit(
            end + 2000, "run.state", {"status": "stopped", "speed": SPEED, "progress": progress, "agents": ON_DUTY}
        )

    def ndjson(self) -> str:
        header = (
            {"kind": "recording"}
            | provenance()
            | {
                "event": HERO_EVENT,
                "run_id": self.run_id,
                "speed": SPEED,
                "alpha": 0.05,
                "recorded_at": iso(RECORDED_AT),
                "note": "Synthetic fixture for development and tests; not a recorded run.",
            }
        )
        lines = [json.dumps(header, ensure_ascii=False, separators=(",", ":"))]
        ordered = sorted(enumerate(self.lines), key=lambda p: (p[1][0], p[0]))
        for n, (_, (at, event, data)) in enumerate(ordered, start=1):
            lines.append(
                json.dumps(
                    {"id": n, "event": event, "data": data, "at_ms": at}, ensure_ascii=False, separators=(",", ":")
                )
            )
        return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------- API fixtures


def collection(schema: str, description: str, examples: list[Any]) -> dict[str, Any]:
    return provenance() | {"schema": schema, "description": description, "examples": examples}


def api_files(
    run: MockRun, cals: dict[str, Calibration], by_event: dict[str, list[Message]], model: Model
) -> dict[str, dict[str, Any]]:
    hero_cal = cals[HERO_EVENT]
    created = RECORDED_AT - timedelta(milliseconds=50)
    llm_on = {
        "mode": "on",
        "breaker": "closed",
        "reason": None,
        "quota_left": 20,
        "resets_at": iso((RECORDED_AT + timedelta(days=1)).replace(hour=0, minute=0, second=0)),
    }
    llm_down = run.llm_state()
    run_obj = {
        "id": run.run_id,
        "event": HERO_EVENT,
        "event_name": EVENT_BY_ID[HERO_EVENT].name,
        "status": "playing",
        "speed": SPEED,
        "progress": 0.0,
        "alpha": 0.05,
        "alpha_options": [alpha_option(hero_cal, a) for a in ALPHAS],
        "llm": llm_on,
        "model_id": hero_cal.model_id,
        "model_version": MODEL_VERSION,
        "calibration_version": CALIBRATION_VERSION,
        "audit_rate": AUDIT_RATE,
        "audit_seed": AUDIT_SEED,
        "created_at": iso(created),
        "expires_at": iso(created + timedelta(hours=24)),
        "auto_guardrail": True,
        "agents": ON_DUTY,
        "report_key": uuid7(run.start_ms - 50, 2),
        "team_keys": {team: uuid7(run.start_ms - 50, 3 + i) for i, team in enumerate(("sar", "medical", "logistics"))},
    }
    run_later = run_obj | {
        "status": "stopped",
        "progress": r6(run.final_progress),
        "alpha": 0.1,
        "llm": llm_down,
        "agents": {"on_duty": False, "decided": 3, "corrected": 3},
    }

    events = []
    for e in LOEO_EVENTS:
        msgs = by_event[e.id]
        events.append(
            {
                "id": e.id,
                "name": e.name,
                "year": e.year,
                "kind": e.kind,
                "n_messages": len(msgs),
                "n_p0": sum(m.is_p0 for m in msgs),
                "duration_s": msgs[-1].t,
                "model_id": f"loeo-{e.id}",
                "alpha_options": [alpha_option(cals[e.id], a) for a in ALPHAS],
            }
        )

    queue_cards = {c.id: c for c in run.cards}
    promoted = next(c for c in run.cards if c.promoted)
    actioned = next(c for c in run.cards if c.actions)
    details = []
    for c in (promoted, actioned):
        details.append(
            {
                "card": c.card(),
                "receipt": run.receipt(c)
                | {
                    "alpha": 0.05,
                    "tau0": hero_cal.tau("s0", 0.05),
                    "tau1": hero_cal.tau("s1", 0.05),
                    "g": store_g(hero_cal.gate(c.msg.s0, c.msg.s1, 0.05), hero_cal.gate(c.msg.s0, c.msg.s1, 0.05) >= 1),
                    "passed": hero_cal.gate(c.msg.s0, c.msg.s1, 0.05) >= 1,
                },
                "probs": {k: r8(p) for k, p in zip(CLASSES, c.msg.probs, strict=True)},
                "run_id": run.run_id,
                "source": "replay",
                "external_id": c.msg.tweet_id,
                "sent_at": iso_ms(c.msg.ms),
                "actions": c.actions,
            }
        )
    assert len(queue_cards) == len(run.cards)

    below = [c for c in run.cards if not c.in_queue]
    below.sort(key=lambda c: -c.received_ms)
    page = [c.card() for c in below[:10]]
    incidents = [run.incident_json(i) for i in run.incidents.values()]
    all_actions = [a for c in run.cards for a in c.actions]
    first = run.drafts[0]
    decided_at = iso_ms(int(RECORDED_AT.timestamp() * 1000) + 40_000)
    n_cited = sum(r["quote"] is not None for r in first["reports"])

    def decided(status: str, text: str) -> dict[str, Any]:
        step = {"at": decided_at, "kind": status, "text": text}
        return first | {"status": status, "steps": first["steps"] + [step], "decided_at": decided_at}

    objection = "The reports name two streets far apart: send a team to each of them."
    objected = {"at": first["steps"][-1]["at"], "kind": "objected", "text": f"Objects: {objection}"}
    unread = {"author": None, "team": None, "summary": None, "needs": [], "people": None}
    seen = [r | {"quote": None} for r in first["reports"]]
    news = "Nothing to assign: These reports are news of the death toll."
    approved = decided("approved", f"Approved: {n_cited} reports assigned to the SAR team.")
    done_at = iso_ms(int(RECORDED_AT.timestamp() * 1000) + 1_900_000)
    answers = [
        {"at": iso_ms(int(RECORDED_AT.timestamp() * 1000) + 90_000), "kind": "taken", "text": "The SAR team took it."},
        {"at": done_at, "kind": "finished", "text": "The SAR team is done."},
    ]
    text_of = {c.id: c.card()["text"] for c in run.cards}
    job = {
        "id": uuid7(run.start_ms, 9100),
        "assigned_at": decided_at,
        "instruction": first["summary"],
        "place": first["place"],
        "reports": [text_of[r["message_id"]] for r in first["reports"] if r["quote"] is not None],
        "state": "finished",
        "state_at": done_at,
    }
    by_hand = {
        "id": uuid7(run.start_ms, 9101),
        "assigned_at": iso_ms(int(RECORDED_AT.timestamp() * 1000) + 2_000_000),
        "instruction": None,
        "place": None,
        "reports": [next(text_of[a["message_id"]] for a in all_actions if a["action"] == "assign")],
        "state": "new",
        "state_at": None,
    }
    board = {"event_name": EVENT_BY_ID[HERO_EVENT].name, "replay": True, "open": True}
    other_drafts = [
        first | unread | {"status": "working", "model": None, "origin": None, "reports": [], "steps": []},
        first | {"objection": objection, "steps": [*first["steps"][:-1], objected]},
        approved,
        approved | {"steps": approved["steps"] + answers},
        decided("dismissed", "Dismissed."),
        first
        | unread
        | {
            "status": "nothing",
            "origin": "cache",
            "reports": seen,
            "steps": [first["steps"][0], {"at": first["steps"][1]["at"], "kind": "nothing", "text": news}],
        },
    ]
    ingest_one = {
        "run_id": run.run_id,
        "source": "webhook",
        "external_id": "msg-0001",
        "text": "Water rising fast on Elm St, Dickinson. 3 people on the roof",
        "sent_at": iso(RECORDED_AT),
    }
    ingest_ids = [uuid7(int(RECORDED_AT.timestamp() * 1000) + 5, 9000 + i) for i in range(3)]
    report = uuid7(int(RECORDED_AT.timestamp() * 1000) + 5, 9003)

    def err(code: str, message: str, retry: int | None = None) -> dict[str, Any]:
        return {"code": code, "message": message, "request_id": f"req-fixture-{code}", "retry_after_s": retry}

    return {
        "health": collection(
            "api/health.schema.json",
            "GET /healthz responses.",
            [
                {"status": "ok", "version": "0.1.0", "commit": COMMIT},
                {"status": "ok", "version": "0.1.0", "commit": None},
            ],
        ),
        "ready": collection(
            "api/ready.schema.json",
            "GET /readyz responses (200 and 503).",
            [
                {"status": "ready", "checks": {"database": "ok", "model": "ok"}},
                {"status": "not_ready", "checks": {"database": "fail", "model": "ok"}},
            ],
        ),
        "error": collection(
            "api/error.schema.json",
            "Error bodies, one per code.",
            [
                err("bad_request", "The request body is not valid JSON."),
                err("unauthorized", "Missing or invalid ingest token."),
                err("not_found", "No run with this id."),
                err("conflict", "This Idempotency-Key was already used with a different body."),
                err("payload_too_large", "A message is larger than 4 KB or the body is larger than 1 MB."),
                err("unprocessable", "Alpha 0.02 cannot be certified for this run."),
                err("rate_limited", "Too many requests from this address.", 30),
                err("too_many_runs", "Five runs are already active. Try again shortly.", 60),
                err("unavailable", "The database is not reachable.", 5),
                err("internal", "Something went wrong. The request id is in the logs."),
            ],
        ),
        "events": collection("api/event-list.schema.json", "GET /v1/events.", [{"events": events}]),
        "run": collection(
            "api/run.schema.json",
            "POST /v1/runs (201), GET /v1/runs/{run_id}, and the pause, resume, stop, speed and alpha responses.",
            [run_obj, run_later],
        ),
        "runs": collection("api/run-list.schema.json", "GET /v1/runs.", [{"runs": [run_later]}, {"runs": []}]),
        "run-create": collection(
            "api/run-create.schema.json",
            "POST /v1/runs bodies.",
            [
                {"event": HERO_EVENT},
                {"event": HERO_EVENT, "speed": 120, "alpha": 0.1, "start_paused": True},
                {"event": "own_messages", "country": "PH"},
            ],
        ),
        "run-speed": collection(
            "api/run-speed.schema.json", "PUT /v1/runs/{run_id}/speed bodies.", [{"speed": 60}, {"speed": 600}]
        ),
        "run-alpha": collection(
            "api/run-alpha.schema.json", "PUT /v1/runs/{run_id}/alpha bodies.", [{"alpha": 0.02}, {"alpha": 0.1}]
        ),
        "run-llm": collection(
            "api/run-llm.schema.json", "PUT /v1/runs/{run_id}/llm bodies.", [{"mode": "simulated_down"}, {"mode": "on"}]
        ),
        "run-guardrail": collection(
            "api/run-guardrail.schema.json",
            "PUT /v1/runs/{run_id}/guardrail bodies.",
            [{"auto": False}, {"auto": True}],
        ),
        "guardrail-tightened": collection(
            "sse/guardrail-tightened.schema.json",
            "guardrail.tightened: an active guarantee in alarm moved the run to the next certified alpha below.",
            [
                {
                    "score": "s0",
                    "from": 0.1,
                    "to": 0.05,
                    "running_n": 239,
                    "running_missed": 54,
                    "fnr_lcb": r6(cs_lower(54, 239, DELTA_SCORE)),
                    "at": iso_ms(int(RECORDED_AT.timestamp() * 1000) + 45_000),
                }
            ],
        ),
        "llm-state": collection(
            "sse/llm-state.schema.json", "PUT /v1/runs/{run_id}/llm responses.", [llm_on, llm_down]
        ),
        "queue": collection(
            "sse/queue-snapshot.schema.json", "GET /v1/runs/{run_id}/queue.", [run.snapshot_05, run.snapshot()]
        ),
        "guarantee": collection(
            "sse/guarantee-updated.schema.json", "GET /v1/runs/{run_id}/guarantee.", [run.guarantee()]
        ),
        "summary": collection(
            "api/summary-page.schema.json",
            "GET /v1/runs/{run_id}/summary.",
            [
                {"items": page, "total": len(below), "next_cursor": "cursor-fixture-2" if len(below) > 10 else None},
                {"items": [], "total": 0, "next_cursor": None},
            ],
        ),
        "incidents": collection(
            "api/incident-list.schema.json", "GET /v1/runs/{run_id}/incidents.", [{"incidents": incidents}]
        ),
        "drafts": collection(
            "api/draft-list.schema.json",
            "GET /v1/runs/{run_id}/drafts: the mock run's drafts, then one in every other state.",
            [{"drafts": run.drafts[::-1]}, {"drafts": other_drafts}],
        ),
        "draft-decision": collection(
            "api/draft-decision.schema.json",
            "POST /v1/drafts/{draft_id}/decision bodies.",
            [{"decision": "approve", "role": "sar"}, {"decision": "dismiss"}],
        ),
        "team-board": collection(
            "api/team-board.schema.json",
            "GET /v1/teams/{team_key}: a team with two assignments, and one with none after the run has stopped.",
            [
                {"team": "sar"} | board | {"assignments": [by_hand, job]},
                {"team": "medical"} | board | {"open": False, "assignments": []},
            ],
        ),
        "assignment-update": collection(
            "api/assignment-update.schema.json",
            "POST /v1/teams/{team_key}/assignments/{assignment_id} bodies.",
            [{"state": "taken"}, {"state": "finished"}],
        ),
        "message-detail": collection("api/message-detail.schema.json", "GET /v1/messages/{message_id}.", details),
        "action-request": collection(
            "api/action-request.schema.json",
            "POST /v1/messages/{message_id}/actions bodies.",
            [
                {"action": "acknowledge"},
                {"action": "assign", "role": "sar"},
                {"action": "wrong_class", "class": "not_humanitarian"},
            ],
        ),
        "action-applied": collection(
            "sse/action-applied.schema.json",
            "POST /v1/messages/{message_id}/actions responses (201, or 200 on a replayed key).",
            all_actions,
        ),
        "ingest-request": collection(
            "api/ingest-request.schema.json",
            "POST /v1/messages bodies.",
            [
                ingest_one,
                {
                    "messages": [
                        ingest_one,
                        ingest_one | {"external_id": "msg-0002", "text": "Shelter at the Katy high school is full"},
                    ]
                },
            ],
        ),
        "ingest-accepted": collection(
            "api/ingest-accepted.schema.json",
            "POST /v1/messages 202 responses.",
            [
                {"accepted": 1, "duplicates": 0, "ids": ingest_ids[:1]},
                {"accepted": 1, "duplicates": 1, "ids": [ingest_ids[1], ingest_ids[1]]},
            ],
        ),
        "try-message": collection(
            "api/try-message.schema.json",
            "POST /v1/runs/{run_id}/messages bodies.",
            [{"text": "Trapped on the second floor at Bayou Dr, Dickinson, 2 kids with me"}],
        ),
        "report-receipt": collection(
            "api/report-receipt.schema.json",
            "POST /v1/reports/{report_key} responses: the map finds no town in the text, then one in the answer.",
            [{"report": report, "place": None}, {"report": report, "place": "Dickinson"}],
        ),
        "message-answered": collection(
            "sse/message-answered.schema.json",
            "message.answered: the sender of a report without a town said where they are.",
            [{"id": ingest_ids[2], "text": "Trapped on the second floor, 2 kids with me\nWhere: Dickinson, Bayou Dr"}],
        ),
        "run-import": collection(
            "api/run-import.schema.json",
            "POST /v1/runs/{run_id}/import bodies.",
            [{"messages": ["Trapped on the roof with my mother near the bridge", "The road to the airport is open"]}],
        ),
        "try-message-accepted": collection(
            "api/try-message-accepted.schema.json",
            "POST /v1/runs/{run_id}/messages 202 responses.",
            [{"id": ingest_ids[2]}],
        ),
    }


# ------------------------------------------------------------------------------- output


def dumps(value: Any, indent: int = 0) -> str:
    """JSON with two-space indent, but arrays of scalars on one line."""
    pad = "  " * indent
    if isinstance(value, dict):
        if not value:
            return "{}"
        items = [f"{pad}  {json.dumps(k)}: {dumps(v, indent + 1)}" for k, v in value.items()]
        return "{\n" + ",\n".join(items) + "\n" + pad + "}"
    if isinstance(value, list):
        if not value:
            return "[]"
        if all(not isinstance(v, dict | list) for v in value):
            return "[" + ", ".join(json.dumps(v, ensure_ascii=False) for v in value) + "]"
        items = [f"{pad}  {dumps(v, indent + 1)}" for v in value]
        return "[\n" + ",\n".join(items) + "\n" + pad + "]"
    return json.dumps(value, ensure_ascii=False)


def build() -> dict[str, str]:
    rng = random.Random(SEED)
    model = make_model(rng)
    by_event = {e.id: make_event_messages(rng, model, e) for e in LOEO_EVENTS}
    cals = {e.id: calibrate(f"loeo-{e.id}", e.id, by_event) for e in LOEO_EVENTS}
    hero_event, hero_msgs, hero_cal = EVENT_BY_ID[HERO_EVENT], by_event[HERO_EVENT], cals[HERO_EVENT]

    run = MockRun(random.Random(SEED + 1), hero_cal, hero_msgs)
    run.play()

    files: dict[str, Any] = {
        "data/events.json": file_events(),
        "data/model.json": file_model(model, HERO_EVENT),
        "data/calibration.json": file_calibration(hero_cal),
        "data/replay.json": file_replay(hero_event, hero_msgs),
        "data/event-stats.json": file_stats(hero_event, hero_msgs),
        "data/hero-sample.json": file_hero(random.Random(SEED + 2), hero_event, hero_msgs, hero_cal),
        "data/golden-scores.json": file_golden(hero_msgs),
        "data/loeo.json": file_loeo(random.Random(SEED + 3), by_event, cals),
        "data/loadtest.json": file_loadtest(),
        "data/phone-mask-cases.json": file_phone_cases(),
    }
    for name, doc in api_files(run, cals, by_event, model).items():
        files[f"api/{name}.json"] = doc
    out = {path: dumps(doc) + "\n" for path, doc in files.items()}
    out["sse/mock-run.ndjson"] = run.ndjson()
    return out


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed files instead of writing")
    args = parser.parse_args(list(argv) if argv is not None else None)
    files = build()
    stale = []
    for rel, text in files.items():
        path = OUT / rel
        if args.check:
            if not path.is_file() or path.read_text(encoding="utf-8") != text:
                stale.append(rel)
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    if args.check:
        for rel in stale:
            print(f"stale: contracts/fixtures/{rel}")
        print(f"{len(files)} fixture(s), {len(stale)} stale")
        return 1 if stale else 0
    print(f"wrote {len(files)} fixture(s) to {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
