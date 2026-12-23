from datetime import datetime, timezone

import pytest

from backend import edgar, ownership


def _owner(cik: str, name: str, officer: bool = False) -> str:
    relationship = ("<isOfficer>1</isOfficer><officerTitle>CFO</officerTitle>" if officer
                    else "<isDirector>true</isDirector>")
    return (f"<reportingOwner><reportingOwnerId><rptOwnerCik>{cik}</rptOwnerCik>"
            f"<rptOwnerName>{name}</rptOwnerName></reportingOwnerId>"
            "<reportingOwnerAddress><rptOwnerStreet1>Never collect this field</rptOwnerStreet1>"
            "</reportingOwnerAddress>"
            f"<reportingOwnerRelationship>{relationship}</reportingOwnerRelationship></reportingOwner>")


def _document(form="4", cik="320193", quantities="9007199254740993.0100", encoding="utf-8") -> bytes:
    return (f"<SEC-DOCUMENT><DOCUMENT><XML><?xml version='1.0' encoding='{encoding}'?>"
            "<ownershipDocument xmlns='urn:example-form4'>"
            f"<documentType>{form}</documentType><periodOfReport>2025-03-13</periodOfReport>"
            f"<issuer><issuerCik>{cik}</issuerCik></issuer>"
            + _owner("2300841", "Sample &amp; Co")
            + _owner("2300842", "Joëlle Example", officer=True)
            + "<nonDerivativeTable><nonDerivativeTransaction>"
            "<securityTitle><value>Common Stock</value></securityTitle>"
            "<transactionDate><value>2025-03-13</value></transactionDate>"
            "<transactionCoding><transactionCode>P</transactionCode></transactionCoding>"
            "<transactionAmounts>"
            f"<transactionShares><value>{quantities}</value></transactionShares>"
            "<transactionPricePerShare><value>23.125000</value><footnoteId id='F1'/></transactionPricePerShare>"
            "<transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode>"
            "</transactionAmounts><postTransactionAmounts>"
            "<sharesOwnedFollowingTransaction><value>9999999999999999.12</value></sharesOwnedFollowingTransaction>"
            "</postTransactionAmounts>"
            "<ownershipNature><directOrIndirectOwnership><value>I</value></directOrIndirectOwnership></ownershipNature>"
            "</nonDerivativeTransaction></nonDerivativeTable>"
            "<derivativeTable><derivativeTransaction>"
            "<securityTitle><value>Option</value></securityTitle>"
            "<transactionDate><value>2025-03-12</value></transactionDate>"
            "<transactionCoding><transactionCode>M</transactionCode></transactionCoding>"
            "<transactionAmounts><transactionShares><value>0</value></transactionShares></transactionAmounts>"
            "<underlyingSecurity><underlyingSecurityTitle><value>Common Stock</value></underlyingSecurityTitle>"
            "<underlyingSecurityShares><value>55.00</value></underlyingSecurityShares></underlyingSecurity>"
            "</derivativeTransaction></derivativeTable></ownershipDocument></XML></DOCUMENT></SEC-DOCUMENT>").encode(encoding)


def _filing(form: str, accession: str, when: str) -> dict:
    flat = accession.replace("-", "")
    return {"form": form, "accession": accession, "filing_date": when[:10], "accepted_at": when,
            "report_date": "2025-03-13", "amendment": form.endswith("/A"),
            "url": f"https://www.sec.gov/Archives/edgar/data/320193/{flat}/{accession}-index.htm"}


def test_ownership_precision_reporting_owner_roles_and_nonattribution():
    report = ownership.normalize_ownership(_document(encoding="iso-8859-1"), "0000320193", "4")
    assert report["period_of_report"] == "2025-03-13"
    assert report["reporting_owners"] == [
        {"cik": "0002300841", "name": "Sample & Co", "roles": ["Director"], "officer_title": None},
        {"cik": "0002300842", "name": "Joëlle Example", "roles": ["Officer"], "officer_title": "CFO"},
    ]
    non_derivative, derivative = report["transactions"]
    assert non_derivative["shares"] == "9007199254740993.0100"
    assert non_derivative["price_per_share"] == "23.125000"
    assert non_derivative["shares_following"] == "9999999999999999.12"
    assert non_derivative["code"] == "P"
    assert non_derivative["direction"] == "A"
    assert non_derivative["ownership_type"] == "I"
    assert non_derivative["has_footnotes"] is True
    assert "owner" not in non_derivative and "owner" not in derivative
    assert derivative["security_type"] == "Derivative"
    assert derivative["shares"] == "0"
    assert derivative["underlying_shares"] == "55.00"
    assert derivative["price_per_share"] is None
    assert "Never collect this field" not in str(report)
    assert ownership.normalize_ownership(_document(quantities="NaN"), "320193", "4")["transactions"][0]["shares"] is None


def test_reject_malformed_wrong_issuer_and_wrong_form():
    for document in (_document(cik="123"), _document(form="4/A"), b"<html>Unavailable</html>",
                     _document().replace(b"<transactionDate>", b"<corrupted>", 1)):
        with pytest.raises(ValueError):
            ownership.normalize_ownership(document, "320193", "4")


def test_related_ownership_links_archive_fallback_and_provider_limits(monkeypatch):
    original = _filing("4", "0002300841-25-000007", "2025-03-14T18:00:00Z")
    amendment = _filing("4/A", "0002300841-25-000009", "2025-03-18T18:00:00Z")
    beneficial = _filing("SCHEDULE 13G/A", "0002300841-25-000011", "2025-03-20T18:00:00Z")
    rows = [beneficial, amendment, original, dict(original)]
    calls = []
    cutoff = datetime(2025, 3, 21, 1, tzinfo=timezone.utc)
    monkeypatch.setattr(edgar, "load_submissions", lambda cik: {"name": "Example Co"})

    def recent(payload, cik, supplied_cutoff):
        assert (cik, supplied_cutoff) == ("0000320193", cutoff)
        return rows

    monkeypatch.setattr(edgar, "recent_filings", recent)

    def archive(url):
        calls.append(url)
        if url.split("/")[6] == "320193":
            raise edgar.SECNotFound("fixture")
        if amendment["accession"] in url:
            return _document(form="4/A")
        return b"Unexpected response"

    monkeypatch.setattr(edgar, "fetch_sec_bytes", archive)
    result = ownership.ownership_snapshot("320193", cutoff=cutoff, limit=2)
    assert result["status"] == "partial"
    assert result["coverage"] == {"candidate_form4_count": 2, "attempted": 2, "loaded": 1, "failed": 1, "limit": 2}
    assert result["related_filings"] == [beneficial]
    assert result["reports"][0]["amendment"] is True
    assert result["reports"][0]["accepted_at"] == amendment["accepted_at"]
    assert len(calls) == 4
    assert all(url.startswith("https://www.sec.gov/Archives/edgar/data/") for url in calls)
    assert result["relationships"][0]["effective_date"] == "2025-03-13"
    assert result["relationships"][0]["type"] == "reported_insider_for"
    assert result["relationships"][0]["evidence"] == amendment["accession"]
    assert result["relationships"][0]["source_url"] == amendment["url"]


def test_require_valid_cik_aware_cutoff_and_bounded_limit(monkeypatch):
    def disabled(_cik):
        raise edgar.SECNotConfigured("fixture")

    monkeypatch.setattr(edgar, "load_submissions", disabled)
    assert ownership.ownership_snapshot(320193)["status"] == "not_configured"
    for cik, limit, cutoff in (("00", 2, None), ("320193", 9, None), ("320193", True, None),
                               ("320193", 2, datetime(2025, 1, 1))):
        with pytest.raises(ValueError):
            ownership.ownership_snapshot(cik, cutoff=cutoff, limit=limit)
