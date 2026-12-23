"""Bounded, read-only SEC EDGAR research. SEC_USER_AGENT must identify the operator."""
from __future__ import annotations

from collections import OrderedDict, defaultdict
from datetime import date, datetime, time, timedelta, timezone
import json
import math
import os
import re
from threading import BoundedSemaphore, Lock
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

COMPANIES = {
    "TSLA": (1318605, "Tesla, Inc."),
    "AAPL": (320193, "Apple Inc."),
    "MSFT": (789019, "Microsoft Corporation"),
    "NVDA": (1045810, "NVIDIA Corporation"),
    "AMZN": (1018724, "Amazon.com, Inc."),
}
TICKERS_URL = "https://www.sec.gov/files/company_tickers_exchange.json"
SUBMISSIONS = "https://data.sec.gov/submissions/CIK{}.json"
FACTS = "https://data.sec.gov/api/xbrl/companyfacts/CIK{}.json"
ACCN = re.compile(r"[0-9]{10}-[0-9]{2}-[0-9]{6}")
SYMBOL = re.compile(r"[A-Z0-9][A-Z0-9.-]{0,15}")
KNOWN_FORMS = re.compile(
    r"(?:10-[KQ]|8-K|6-K|20-F|40-F|13F-(?:HR|NT)|[345]|(?:SC )?13[DG]|S-[13468](?:ASR| POS)?|"
    r"F-[13468](?:ASR| POS)?|DEF 14A|DEFA14A)(?:/A)?"
)
ANCHORS = {"revenue", "net_income", "operating_income", "operating_cash_flow", "capital_expenditure"}
FACT_FIELDS = {
    "revenue": ("duration", "USD", "us-gaap", ("RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet")),
    "gross_profit": ("duration", "USD", "us-gaap", ("GrossProfit",)),
    "operating_income": ("duration", "USD", "us-gaap", ("OperatingIncomeLoss",)),
    "net_income": ("duration", "USD", "us-gaap", ("NetIncomeLoss", "ProfitLoss")),
    "operating_cash_flow": ("duration", "USD", "us-gaap", ("NetCashProvidedByUsedInOperatingActivities",)),
    "capital_expenditure": ("duration", "USD", "us-gaap", ("PaymentsToAcquirePropertyPlantAndEquipment",)),
    "depreciation_amortization": ("duration", "USD", "us-gaap", ("DepreciationDepletionAndAmortization", "DepreciationAndAmortization")),
    "diluted_shares": ("duration", "shares", "us-gaap", ("WeightedAverageNumberOfDilutedSharesOutstanding",)),
    "shares_outstanding": ("instant", "shares", "dei", ("EntityCommonStockSharesOutstanding",)),
    "total_assets": ("instant", "USD", "us-gaap", ("Assets",)),
    "total_liabilities": ("instant", "USD", "us-gaap", ("Liabilities",)),
    "current_assets": ("instant", "USD", "us-gaap", ("AssetsCurrent",)),
    "current_liabilities": ("instant", "USD", "us-gaap", ("LiabilitiesCurrent",)),
    "inventory": ("instant", "USD", "us-gaap", ("InventoryNet",)),
    "cash_and_equivalents": ("instant", "USD", "us-gaap", ("CashAndCashEquivalentsAtCarryingValue",)),
    "total_debt": ("instant", "USD", "us-gaap", ("DebtCurrentAndNoncurrent",)),
    "current_debt": ("instant", "USD", "us-gaap", ("LongTermDebtCurrent",)),
    "noncurrent_debt": ("instant", "USD", "us-gaap", ("LongTermDebtNoncurrent",)),
    "stockholders_equity": ("instant", "USD", "us-gaap", ("StockholdersEquity",)),
}
FACT_TAGS = {
    "net_income": ["NetIncomeLoss"],
    "total_assets": ["Assets"],
    "revenue": list(FACT_FIELDS["revenue"][3]),
}
_MAX_RESPONSE = 12_000_000
_MAX_CACHE_BYTES = 48_000_000
_FRESH_SECONDS = 6 * 3600
_cache: OrderedDict[str, tuple[float, bytes]] = OrderedDict()
_lock = Lock()
_connections = BoundedSemaphore(3)
_next_request = 0.0
_cooldown = 0.0


class SECUnavailable(RuntimeError):
    pass


class SECNotConfigured(SECUnavailable):
    pass


class SECNotFound(SECUnavailable):
    pass


class _RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_opener = build_opener(_RejectRedirect())


def canonical_cik(value: str | int) -> str:
    raw = str(value)
    if not re.fullmatch(r"[0-9]{1,10}", raw) or int(raw) == 0:
        raise ValueError("Use a nonzero SEC CIK of one to ten digits.")
    return raw.zfill(10)


def _valid_upstream(url: str) -> bool:
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.query or parts.fragment:
        return False
    if parts.netloc == "data.sec.gov":
        return bool(re.fullmatch(r"/(?:submissions/CIK[0-9]{10}|api/xbrl/companyfacts/CIK[0-9]{10})\.json", parts.path))
    return parts.netloc == "www.sec.gov" and (url == TICKERS_URL or bool(re.fullmatch(
        r"/Archives/edgar/data/[0-9]{1,10}/[0-9]{18}/[0-9]{10}-[0-9]{2}-[0-9]{6}\.txt", parts.path
    )))


def fetch_sec_bytes(url: str) -> bytes:
    """Shared provider access. URLs are fixed or assembled from validated SEC IDs."""
    global _next_request, _cooldown
    if not _valid_upstream(url):
        raise ValueError("Use a supported SEC source.")
    agent = os.getenv("SEC_USER_AGENT", "").strip()
    if "@" not in agent:
        raise SECNotConfigured("The SEC feed needs an organization and monitored contact email.")
    with _lock:
        now = monotonic()
        cached = _cache.get(url)
        if cached and cached[0] > now:
            _cache.move_to_end(url)
            return cached[1]
        if _cooldown > now:
            raise SECUnavailable("SEC provider cooldown is active.")
    if not _connections.acquire(blocking=False):
        raise SECUnavailable("SEC research is temporarily busy.")
    try:
        with _lock:
            # Another request may have populated this entry while the connection opened.
            now = monotonic()
            cached = _cache.get(url)
            if cached and cached[0] > now:
                _cache.move_to_end(url)
                return cached[1]
            delay = max(0.0, _next_request - now)
            _next_request = now + delay + 0.20
        if delay:
            sleep(delay)
        req = Request(url, headers={
            "User-Agent": agent, "Accept": "application/json,text/plain", "Accept-Encoding": "identity",
        })
        with _opener.open(req, timeout=6) as response:
            payload = response.read(_MAX_RESPONSE + 1)
        if not payload or len(payload) > _MAX_RESPONSE:
            raise SECUnavailable("SEC response is outside the supported size bounds.")
        with _lock:
            _cache[url] = (monotonic() + _FRESH_SECONDS, payload)
            _cache.move_to_end(url)
            while len(_cache) > 48 or sum(len(item[1]) for item in _cache.values()) > _MAX_CACHE_BYTES:
                _cache.popitem(last=False)
        return payload
    except HTTPError as error:
        if error.code == 404:
            raise SECNotFound("SEC source not found.") from error
        if error.code == 429:
            with _lock:
                _cooldown = monotonic() + 60
        raise SECUnavailable("The SEC source could not be retrieved.") from error
    except (OSError, URLError, ValueError) as error:
        raise SECUnavailable("The SEC source could not be retrieved.") from error
    finally:
        _connections.release()


def _json(url: str) -> dict:
    try:
        payload = json.loads(fetch_sec_bytes(url))
    except (ValueError, RecursionError) as error:
        raise SECUnavailable("The SEC source returned an invalid document.") from error
    if not isinstance(payload, dict):
        raise SECUnavailable("The SEC source returned an invalid document.")
    return payload


def _object(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def _array(value: object) -> list:
    return value if isinstance(value, list) else []


def _text(value: object, length: int = 200) -> str | None:
    return value.strip()[:length] or None if isinstance(value, str) else None


def _date(value: object) -> date | None:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _accepted(value: object) -> datetime | None:
    if not isinstance(value, str) or len(value) > 35 or "T" not in value:
        return None
    try:
        stamp = datetime.fromisoformat(value)
        return stamp.astimezone(timezone.utc) if stamp.tzinfo is not None else None
    except (OverflowError, ValueError):
        return None


def _iso(stamp: datetime | date | None) -> str | None:
    return stamp.isoformat().replace("+00:00", "Z") if stamp is not None else None


def _filing_url(cik: str, accession: str) -> str:
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/{accession}-index.html"


def _fallback_registry() -> list[dict]:
    return [{"cik": canonical_cik(cik), "symbol": symbol, "company_name": name, "exchange": None}
            for symbol, (cik, name) in COMPANIES.items()]


def search_companies(query: str, limit: int = 15) -> dict:
    items = []
    source = TICKERS_URL
    try:
        registry = _json(source)
        fields, records = _array(registry.get("fields")), _array(registry.get("data"))
        if not all(label in fields for label in ("cik", "name", "ticker", "exchange")) or not records:
            raise SECUnavailable("Invalid company registry.")
        positions = [fields.index(label) for label in ("cik", "name", "ticker", "exchange")]
        for record in records[:45_000]:
            if not isinstance(record, list) or len(record) <= max(positions):
                continue
            value, name, ticker, exchange = (record[position] for position in positions)
            symbol = _text(ticker, 20)
            if not (symbol and SYMBOL.fullmatch(symbol.upper()) and _text(name)):
                continue
            try:
                cik = canonical_cik(value)
            except ValueError:
                continue
            items.append({"cik": cik, "symbol": symbol.upper(), "company_name": _text(name), "exchange": _text(exchange, 24)})
        if not items:
            raise SECUnavailable("Invalid company registry.")
        status, message = "ok", "SEC company ticker registry. Listings and classifications are current reference data."
    except SECNotConfigured:
        items, source = _fallback_registry(), None
        status, message = "not_configured", "SEC access requires an operator organization and contact email. Showing built-in company links."
    except SECUnavailable:
        items, source = _fallback_registry(), None
        status, message = "unavailable", "The SEC company registry is unavailable. Showing built-in company links."
    q = query.strip().casefold()
    cik_query = q.lstrip("0") if q.isascii() and q.isdigit() else None

    def rank(item: dict) -> int | None:
        ticker = item["symbol"].casefold()
        name = item["company_name"].casefold()
        if (cik_query and cik_query == item["cik"].lstrip("0")) or q == ticker:
            return 0
        if ticker.startswith(q):
            return 1
        if q in name:
            return 2
        return None

    matches = [(position, item) for item in items if (position := rank(item)) is not None]
    matches.sort(key=lambda row: (row[0], row[1]["symbol"], row[1]["cik"]))
    distinct = { (row["cik"], row["symbol"], row["exchange"]): row for _, row in matches }
    return {"status": status, "items": list(distinct.values())[:limit], "source": source, "message": message}


def load_submissions(cik: str | int) -> dict:
    cid = canonical_cik(cik)
    payload = _json(SUBMISSIONS.format(cid))
    try:
        actual = canonical_cik(payload.get("cik"))
    except ValueError:
        actual = None
    if actual != cid or not _text(payload.get("name")):
        raise SECUnavailable("Unexpected SEC company identity.")
    return payload


def recent_filings(payload: dict, cik: str | int, cutoff: datetime | None = None) -> list[dict]:
    """Return normalized filings. A cutoff requires a known SEC acceptance timestamp."""
    cid = canonical_cik(cik)
    recent = _object(_object(payload.get("filings")).get("recent"))
    columns = {key: _array(recent.get(key)) for key in (
        "form", "filingDate", "reportDate", "acceptanceDateTime", "accessionNumber",
    )}
    rows = []
    seen = set()
    for index, raw in enumerate(columns["accessionNumber"][:1500]):
        def field(key: str):
            values = columns[key]
            return values[index] if index < len(values) else None

        form = field("form")
        filed, reported = _date(field("filingDate")), _date(field("reportDate"))
        accepted = _accepted(field("acceptanceDateTime"))
        if not isinstance(raw, str) or not ACCN.fullmatch(raw) or raw in seen:
            continue
        if not isinstance(form, str) or not KNOWN_FORMS.fullmatch(form) or not filed:
            continue
        if cutoff is not None and (accepted is None or accepted >= cutoff):
            continue
        seen.add(raw)
        rows.append({
            "form": form, "filing_date": _iso(filed), "report_date": _iso(reported),
            "accepted_at": _iso(accepted), "accession": raw, "amendment": form.endswith("/A"),
            "url": _filing_url(cid, raw),
        })
    return sorted(rows, key=lambda row: (
        _accepted(row["accepted_at"]) or datetime.combine(_date(row["filing_date"]), time.max, timezone.utc),
        row["accession"],
    ), reverse=True)


def _number(value: object) -> bool:
    if type(value) is int:
        return abs(value) <= 10**25
    return type(value) is float and math.isfinite(value) and abs(value) <= 10**25


def normalize_statements(companyfacts: dict, cik: str | int, filings: list[dict], period: str,
                         cutoff: datetime, *, require_acceptance: bool) -> list[dict]:
    """Select one fact per field and exact fiscal window without synthesizing quarters."""
    if period not in {"annual", "quarterly"}:
        raise ValueError("Unsupported fiscal period.")
    cid = canonical_cik(cik)
    accession_map = {row["accession"]: row for row in filings}
    taxonomy = _object(companyfacts.get("facts"))
    durations: dict = defaultdict(dict)
    instants: dict = defaultdict(dict)
    for label, (kind, unit, scheme, tags) in FACT_FIELDS.items():
        versions: dict = defaultdict(list)
        concepts = _object(taxonomy.get(scheme))
        for priority, tag in enumerate(tags):
            rows = _array(_object(_object(concepts.get(tag)).get("units")).get(unit))
            for row in rows:
                if not isinstance(row, dict):
                    continue
                start = _date(row.get("start"))
                end, filed = _date(row.get("end")), _date(row.get("filed"))
                accession, form, value = row.get("accn"), row.get("form"), row.get("val")
                if (not isinstance(accession, str) or not ACCN.fullmatch(accession)
                    or not isinstance(form, str) or form not in {"10-K", "10-K/A", "10-Q", "10-Q/A"}
                    or not end or not filed or end > filed or filed > cutoff.date() or not _number(value)):
                    continue
                if kind == "duration":
                    days = (end - start).days + 1 if start else 0
                    if period == "annual":
                        if not 330 <= days <= 390 or form.removesuffix("/A") != "10-K":
                            continue
                    elif not 65 <= days <= 110:
                        continue
                elif row.get("start") not in (None, ""):
                    continue
                filing = accession_map.get(accession)
                # Facts with inconsistent accession metadata cannot borrow a timestamp.
                if filing and (filing["form"] != form or filing["filing_date"] != filed.isoformat()):
                    continue
                accepted = _accepted(filing["accepted_at"]) if filing else None
                if (accepted is not None and accepted >= cutoff) or (accepted is None and require_acceptance):
                    continue
                stamp = accepted or datetime.combine(filed, time.max, timezone.utc)
                version = {"value": value, "unit": unit, "tag": tag, "form": form, "accession": accession,
                           "filed": _iso(filed), "available_at": _iso(accepted), "url": _filing_url(cid, accession)}
                versions[(start, end, accession, tag)].append(((stamp, -priority, accession), version))
        target = durations if kind == "duration" else instants
        for (start, end, _, _), options in versions.items():
            if len({record["value"] for _, record in options}) != 1:
                # Dimensions or anomalies can provide conflicting values in a single fact context.
                continue
            rank, fact = max(options, key=lambda item: item[0])
            group = target[(start, end) if kind == "duration" else end]
            if label not in group or rank > group[label][0]:
                group[label] = (rank, fact)

    period_ends = {}
    for (start, end), values in durations.items():
        if not ANCHORS.intersection(values):
            continue
        scope = ANCHORS.intersection(values)
        priority = (
            "revenue" in scope, len(scope), len(values),
            max(values[key][0] for key in scope), start,
        )
        if end not in period_ends or priority > period_ends[end][0]:
            period_ends[end] = (priority, start, values)
    return [
        {"period_start": _iso(start), "period_end": _iso(end),
         "values": {key: value for key, (_, value) in {**values, **instants.get(end, {})}.items()}}
        for end in sorted(period_ends, reverse=True)[:(12 if period == "annual" else 40)]
        for _, start, values in [period_ends[end]]
    ]


def company_research(cik: str | int, period: str = "annual", as_of: date | None = None) -> dict:
    cid = canonical_cik(cik)
    cutoff = datetime.combine(as_of + timedelta(days=1), time.min, timezone.utc) if as_of else datetime.now(timezone.utc)
    default = next((item for item in _fallback_registry() if item["cik"] == cid), None)
    filing_page = f"https://www.sec.gov/edgar/browse/?CIK={int(cid)}&owner=include"
    base = {
        "profile": {"cik": cid, "symbols": [default["symbol"]] if default else [],
                    "company_name": default["company_name"] if default else None,
                    "sic": None, "industry": None, "description": None, "fiscal_year_end": None, "exchanges": []},
        "filings": [], "statements": [], "period": period, "cutoff": _iso(cutoff),
        "historical_cutoff": as_of is not None, "retrieved_at": _iso(datetime.now(timezone.utc)), "filing_page": filing_page,
        "sources": {"submissions": SUBMISSIONS.format(cid), "companyfacts": FACTS.format(cid)},
    }
    try:
        submissions = load_submissions(cid)
    except SECNotConfigured as error:
        return {**base, "status": "not_configured", "message": str(error)}
    except SECNotFound:
        return {**base, "status": "not_found", "message": "No SEC submissions record was found for this CIK."}
    except SECUnavailable:
        return {**base, "status": "unavailable", "message": "SEC issuer filings are currently unavailable."}
    profile = {
        "cik": cid, "company_name": _text(submissions.get("name")),
        "symbols": [value for item in _array(submissions.get("tickers"))[:30] if (value := _text(item, 16))],
        "exchanges": [value for item in _array(submissions.get("exchanges"))[:30] if (value := _text(item, 24))],
        "sic": _text(submissions.get("sic"), 4), "industry": _text(submissions.get("sicDescription")),
        "description": _text(submissions.get("description"), 1200), "fiscal_year_end": _text(submissions.get("fiscalYearEnd"), 4),
    }
    filings = recent_filings(submissions, cid)
    available = [
        row for row in filings
        if ((stamp := _accepted(row["accepted_at"])) is not None and stamp < cutoff)
        or (stamp is None and as_of is None and _date(row["filing_date"]) <= cutoff.date())
    ]
    result = {**base, "profile": profile, "filings": available[:250]}
    try:
        facts = _json(FACTS.format(cid))
        if canonical_cik(facts.get("cik")) != cid:
            raise SECUnavailable("Unexpected SEC company facts identity.")
        statements = normalize_statements(facts, cid, filings, period, cutoff, require_acceptance=as_of is not None)
    except (SECUnavailable, ValueError):
        return {**result, "status": "partial", "message": "Company profile and available filings loaded. Company facts are currently unavailable."}
    message = ("Historical financial facts use reported units and fiscal windows. Publication timestamps are available only "
               "when matched to recent SEC submissions. Company profile fields are current. Filing history and normalized statement coverage are limited.")
    return {**result, "status": "ok", "statements": statements, "message": message}


def pick_fact(usgaap: dict, tags: list[str]):
    """Legacy compact company card endpoint."""
    for tag in tags:
        values = _array(_object(_object(usgaap.get(tag)).get("units")).get("USD"))
        rows = [v for v in values if isinstance(v, dict) and v.get("form") in ("10-K", "10-Q")
                and _date(v.get("filed")) and _date(v.get("end")) and _number(v.get("val"))]
        if rows:
            result = max(rows, key=lambda row: (row["filed"], row["end"]))
            return {"value": result["val"], "period_end": result["end"], "filed": result["filed"],
                    "form": result["form"], "accession": result.get("accn"), "taxonomy_tag": tag, "unit": "USD"}
    return None


def company_snapshot(symbol: str) -> dict:
    if symbol not in COMPANIES:
        raise ValueError("Supported tickers: " + ", ".join(COMPANIES))
    cik, name = COMPANIES[symbol]
    source = FACTS.format(canonical_cik(cik))
    base = {"symbol": symbol, "company_name": name, "source": source,
            "filing_page": f"https://www.sec.gov/edgar/browse/?CIK={cik}&owner=exclude",
            "source_type": "SEC_EDGAR", "live_stock_quote": False, "not_investment_advice": True}
    try:
        data = _object(_object(_json(source).get("facts")).get("us-gaap"))
    except SECNotConfigured:
        return {**base, "status": "not_configured", "facts": {},
                "message": "The SEC research feed needs a declared organization and contact email. Use the issuer's official filing page meanwhile."}
    except SECUnavailable:
        return {**base, "status": "unavailable", "facts": {},
                "message": "SEC data temporarily unavailable. Open the official filings link instead."}
    return {**base, "status": "ok", "facts": {label: value for label, tags in FACT_TAGS.items() if (value := pick_fact(data, tags))},
            "as_of_request": _iso(datetime.now(timezone.utc)),
            "message": "SEC filing data, not live quotes. Compare fiscal periods before drawing conclusions."}
