from datetime import datetime, timezone

from backend.edgar import normalize_statements


def test_point_in_time_amendments_and_quarter_selection():
    cik = "0000001234"
    original, revision, cumulative = [f"0000001234-24-00000{i}" for i in (1, 2, 3)]
    rows = [
        {"start": "2024-04-01", "end": "2024-06-30", "val": 87, "accn": original, "form": "10-Q", "filed": "2024-08-01"},
        {"start": "2024-04-01", "end": "2024-06-30", "val": 92, "accn": revision, "form": "10-Q/A", "filed": "2024-09-01"},
        {"start": "2024-01-01", "end": "2024-06-30", "val": 170, "accn": cumulative, "form": "10-Q", "filed": "2024-09-01"},
    ]
    documents = [{"accession": item["accn"], "form": item["form"], "filing_date": item["filed"],
                  "accepted_at": item["filed"] + "T15:00:00Z"} for item in rows]
    facts = {"facts": {"us-gaap": {"RevenueFromContractWithCustomerExcludingAssessedTax": {"units": {"USD": rows}}}}}
    cutoff = lambda month, day: datetime(2024, month, day, tzinfo=timezone.utc)
    early = normalize_statements(facts, cik, documents, "quarterly", cutoff(8, 2), require_acceptance=True)
    later = normalize_statements(facts, cik, documents, "quarterly", cutoff(9, 2), require_acceptance=True)
    assert [item["values"]["revenue"]["value"] for item in early] == [87]
    assert [item["values"]["revenue"]["value"] for item in later] == [92]
    assert later[0]["values"]["revenue"]["accession"] == revision
    assert normalize_statements(facts, cik, [], "quarterly", cutoff(9, 2), require_acceptance=True) == []
    assert normalize_statements(facts, cik, documents, "annual", cutoff(9, 2), require_acceptance=True) == []
