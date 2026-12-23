"""Bounded SEC Form 4 ownership evidence.

Issuer submissions identify candidate disclosures. Each normalized XML document
must name the intended issuer. Reported owners and transactions are distinct
because a single filing can cover several reporting owners.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any
from xml.etree import ElementTree
import re

from . import edgar

ARCHIVE = "https://www.sec.gov/Archives/edgar/data"
MAX_REPORTS = 8
MAX_TRANSACTIONS = 100
MAX_XML_BYTES = 2_000_000
FORMS = frozenset(("3", "4", "5", "SC 13D", "SC 13G", "SCHEDULE 13D", "SCHEDULE 13G", "DEF 14A"))
OWNERSHIP_BROWSE = "https://www.sec.gov/edgar/browse/?CIK={cik}&owner=include"
ACCESSION = re.compile(r"[0-9]{10}-[0-9]{2}-[0-9]{6}")
DECIMAL = re.compile(r"[0-9]{1,24}(?:\.[0-9]{1,16})?")
XML_START = re.compile(rb"<ownershipDocument(?:\s|>)")
DTD = re.compile(rb"<!\s*(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)
XML_DECLARATION = re.compile(rb"<\?xml\s[^?]*\?>\s*$")


def _form(raw: str) -> str:
    return raw.strip().upper().removesuffix("/A")


def _cik(raw: str | int) -> str:
    value = str(raw)
    if not re.fullmatch(r"[0-9]{1,10}", value) or int(value) < 1:
        raise ValueError("Invalid SEC CIK")
    return value.zfill(10)


def _date(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return value if date.fromisoformat(value).isoformat() == value else None
    except ValueError:
        return None


def _text(root: ElementTree.Element, path: str, max_chars: int = 200) -> str | None:
    value = root.findtext(path, "").strip()
    return " ".join(value[:max_chars].split()) or None


def _number(root: ElementTree.Element, path: str) -> str | None:
    raw = _text(root, path)
    return format(Decimal(raw), "f") if raw and DECIMAL.fullmatch(raw) else None


def _tag_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _read_xml(document: bytes) -> ElementTree.Element:
    start = XML_START.search(document)
    if start is None:
        raise ValueError("Ownership XML unavailable")
    end = document.find(b"</ownershipDocument>", start.end())
    xml_length = end + len(b"</ownershipDocument>") - start.start()
    if end < 0 or xml_length > MAX_XML_BYTES or DTD.search(document):
        raise ValueError("Unsupported ownership XML")
    prefix = document[max(0, start.start() - 240):start.start()]
    declaration = XML_DECLARATION.search(prefix)
    try:
        root = ElementTree.fromstring((declaration.group() if declaration else b"") +
                                      document[start.start():start.start() + xml_length])
    except ElementTree.ParseError as error:
        raise ValueError("Invalid ownership XML") from error
    for node in root.iter():
        node.tag = _tag_name(node.tag)
    return root


def _reporting_owner(node: ElementTree.Element) -> dict[str, Any] | None:
    name = _text(node, "./reportingOwnerId/rptOwnerName")
    raw_cik = _text(node, "./reportingOwnerId/rptOwnerCik")
    try:
        cik = _cik(raw_cik or "")
    except ValueError:
        return None
    if not name:
        return None
    roles = []
    for field, title in (
        ("isDirector", "Director"),
        ("isOfficer", "Officer"),
        ("isTenPercentOwner", "10% owner"),
        ("isOther", "Other"),
    ):
        if (_text(node, f"./reportingOwnerRelationship/{field}") or "").lower() in ("1", "true"):
            roles.append(title)
    return {
        "cik": cik,
        "name": name,
        "roles": roles,
        "officer_title": _text(node, "./reportingOwnerRelationship/officerTitle") if "Officer" in roles else None,
    }


def _transaction(node: ElementTree.Element, security_type: str) -> dict[str, Any] | None:
    transaction_date = _date(_text(node, "./transactionDate/value"))
    title = _text(node, "./securityTitle/value")
    if transaction_date is None or title is None:
        return None
    coding = _text(node, "./transactionCoding/transactionCode")
    direction = _text(node, "./transactionAmounts/transactionAcquiredDisposedCode/value")
    ownership = _text(node, "./ownershipNature/directOrIndirectOwnership/value")
    return {
        "security_type": security_type,
        "security_title": title,
        "transaction_date": transaction_date,
        "code": coding if coding and re.fullmatch(r"[A-Z]", coding) else None,
        "direction": direction if direction in ("A", "D") else None,
        "shares": _number(node, "./transactionAmounts/transactionShares/value"),
        "price_per_share": _number(node, "./transactionAmounts/transactionPricePerShare/value"),
        "shares_following": _number(node, "./postTransactionAmounts/sharesOwnedFollowingTransaction/value"),
        "ownership_type": ownership if ownership in ("D", "I") else None,
        "underlying_security": _text(node, "./underlyingSecurity/underlyingSecurityTitle/value"),
        "underlying_shares": _number(node, "./underlyingSecurity/underlyingSecurityShares/value"),
        "has_footnotes": any(True for _ in node.iter("footnoteId")),
    }


def normalize_ownership(document: bytes, issuer_cik: str | int, expected_form: str) -> dict:
    """Parse one filing. Numeric values remain exact decimal strings."""
    root = _read_xml(document)
    if _text(root, "./documentType") != expected_form or _form(expected_form) != "4":
        raise ValueError("Unexpected ownership form")
    if _cik(_text(root, "./issuer/issuerCik") or "") != _cik(issuer_cik):
        raise ValueError("Unexpected issuer in ownership document")

    owners = {}
    for node in root.findall("./reportingOwner"):
        if (owner := _reporting_owner(node)) is not None:
            owners.setdefault(owner["cik"], owner)
        if len(owners) >= 25:
            break
    transactions = []
    examined = 0
    for path, security_type in (
        ("./nonDerivativeTable/nonDerivativeTransaction", "Non-derivative"),
        ("./derivativeTable/derivativeTransaction", "Derivative"),
    ):
        for node in root.iterfind(path):
            examined += 1
            if examined > MAX_TRANSACTIONS:
                break
            if (row := _transaction(node, security_type)) is not None:
                transactions.append(row)
        if examined > MAX_TRANSACTIONS:
            break
    return {
        "period_of_report": _date(_text(root, "./periodOfReport")),
        "reporting_owners": list(owners.values()),
        "transactions": transactions,
        "transactions_truncated": examined > MAX_TRANSACTIONS,
        "unreadable_transactions": min(examined, MAX_TRANSACTIONS) - len(transactions),
    }


def _archive_urls(cik: str, accession: str) -> tuple[str, ...]:
    if not ACCESSION.fullmatch(accession):
        raise ValueError("Invalid SEC accession")
    digits = accession.replace("-", "")
    submitter = accession.split("-", 1)[0]
    allowed = dict.fromkeys((str(int(cik)), str(int(submitter))))
    return tuple(f"{ARCHIVE}/{directory}/{digits}/{accession}.txt" for directory in allowed if directory != "0")


def _read_filing(cik: str, filing: dict) -> tuple[dict, str]:
    for url in _archive_urls(cik, filing["accession"]):
        try:
            payload = edgar.fetch_sec_bytes(url)
        except edgar.SECNotFound:
            continue
        return normalize_ownership(payload, cik, filing["form"]), url
    raise edgar.SECUnavailable("The public Form 4 archive document is unavailable")


def ownership_snapshot(cik: str | int, *, cutoff: datetime | None = None, limit: int = 6) -> dict:
    """Return recent official issuer disclosures and bounded reported insider activity."""
    cik = _cik(cik)
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= MAX_REPORTS:
        raise ValueError("Ownership report limit must be between 1 and 8")
    if cutoff is not None and (cutoff.tzinfo is None or cutoff.utcoffset() is None):
        raise ValueError("The ownership cutoff requires a UTC offset")
    result = {
        "cik": cik,
        "issuer_name": None,
        "cutoff": cutoff.astimezone(timezone.utc).isoformat() if cutoff else None,
        "source_url": OWNERSHIP_BROWSE.format(cik=cik),
        "reports": [],
        "related_filings": [],
        "relationships": [],
        "coverage": {"candidate_form4_count": 0, "attempted": 0, "loaded": 0, "failed": 0, "limit": limit},
        "limitations": [
            "Coverage uses recent SEC issuer submissions. A filing may appear under a reporting owner's CIK instead.",
            "Reported quantities and prices are filing values. Consult footnotes, transaction codes and amendments before interpreting them.",
            "The same transactions may appear in original filings and amendments. No ownership, voting power or transaction totals are inferred.",
            "Joint filings identify reporting owners at filing level. The disclosed rows are not attributed to a particular joint filer.",
            "Related 13D, 13G, Form 3, Form 5 and proxy entries link to primary disclosures. They do not supply an institutional ownership census.",
        ],
    }
    try:
        submissions = edgar.load_submissions(cik)
        recent = edgar.recent_filings(submissions, cik, cutoff)
    except edgar.SECNotConfigured:
        return {**result, "status": "not_configured"}
    except edgar.SECUnavailable:
        return {**result, "status": "unavailable"}

    name = submissions.get("name")
    result["issuer_name"] = " ".join(name[:200].split()) if isinstance(name, str) else None
    ownership = [row for row in recent if _form(row["form"]) in FORMS]
    result["related_filings"] = [row for row in ownership if _form(row["form"]) != "4"][:24]
    candidates = {row["accession"]: row for row in reversed(ownership) if _form(row["form"]) == "4"}
    ordered = sorted(candidates.values(), key=lambda row: (row.get("accepted_at") or row["filing_date"], row["accession"]),
                     reverse=True)
    coverage = result["coverage"]
    coverage["candidate_form4_count"] = len(ordered)
    for filing in ordered[:limit]:
        coverage["attempted"] += 1
        try:
            parsed, archive = _read_filing(cik, filing)
        except (edgar.SECUnavailable, ValueError):
            coverage["failed"] += 1
            continue
        coverage["loaded"] += 1
        result["reports"].append({**filing, **parsed, "archive_url": archive})
        for owner in parsed["reporting_owners"]:
            result["relationships"].append({
                "from_cik": owner["cik"],
                "from_name": owner["name"],
                "to_cik": cik,
                "to_name": result["issuer_name"],
                "type": "reported_insider_for",
                "roles": owner["roles"],
                "effective_date": parsed["period_of_report"],
                "accepted_at": filing.get("accepted_at"),
                "evidence": filing["accession"],
                "source_url": filing["url"],
                "limitations": "The disclosure identifies a reporting relationship. It does not establish current ownership or control.",
            })
    return {**result, "status": "partial" if coverage["failed"] else "ok"}
