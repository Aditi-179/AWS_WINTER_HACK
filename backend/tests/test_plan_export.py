"""The local and Lambda export routes use the displayed plan unchanged."""

import csv
import io
import json
import xml.etree.ElementTree as ET

from local_dev_server import export_seating
from solver_lambda.data_generator import generate_custom_tables
from solver_lambda.handler import lambda_handler
from solver_lambda.models import Guest
from solver_lambda.plan_export import PlanExportRequest


def payload(format: str) -> dict:
    guest = Guest(
        guest_id="G1", name="=SUM(1,2)", family_id="F1", current_table_id="T1"
    )
    return {
        "event_name": "Asha & Ravi",
        "version": 2,
        "status": "approved",
        "format": format,
        "tables": [table.model_dump() for table in generate_custom_tables(4)],
        "guests": [guest.model_dump()],
    }


def test_csv_export_includes_names_and_empty_tables():
    response = export_seating(PlanExportRequest.model_validate(payload("csv")))
    assert response.status_code == 200
    rows = list(csv.DictReader(io.StringIO(response.body.decode("utf-8-sig"))))
    assert len(rows) == 4
    assert rows[0]["Table No"] == "T1"
    assert rows[0]["Guest Name"] == "'=SUM(1,2)"
    assert rows[0]["Guests at Table"] == "1"
    assert rows[1]["Guest Name"] == ""


def test_svg_export_is_valid_image_and_lambda_matches_local_route():
    request = payload("svg")
    local = export_seating(PlanExportRequest.model_validate(request))
    cloud = lambda_handler({"rawPath": "/seating/export", "body": json.dumps(request)})
    assert local.status_code == cloud["statusCode"] == 200
    assert cloud["headers"]["Content-Type"].startswith("image/svg+xml")
    assert ET.fromstring(local.body).tag.endswith("svg")
    assert "Asha &amp; Ravi" in cloud["body"]
    assert "T1" in cloud["body"]
    assert local.body.decode() == cloud["body"]


def test_image_directory_matches_each_assignment_even_with_duplicate_names():
    request = payload("svg")
    request["status"] = "proposed"
    request["tables"] = [request["tables"][i] for i in (0, 3)]
    request["guests"] = [
        dict(request["guests"][0], name=name, guest_id=gid, current_table_id=tid)
        for tid, gid, name in [
            ("T4", "G003", "Meera Rao"),
            ("T1", "G002", "Meera Rao"),
            ("T1", "G001", "Asha & <Kabir>"),
            ("T4", "G004", "अनन्या जोशी"),
        ]
    ]
    svg = ET.fromstring(export_seating(PlanExportRequest.model_validate(request)).body)
    cards = {g.attrib["data-table"]: list(g.itertext()) for g in svg.findall(".//*[@data-table]")}
    assert set(cards) == {"T1", "T4"}
    assert cards["T1"][-4:] == ["Asha & <Kabir>", "G001", "Meera Rao", "G002"]
    assert cards["T4"][-4:] == ["Meera Rao", "G003", "अनन्या जोशी", "G004"]
    assert "Proposed  ·  v2" in list(svg.itertext())


def test_image_wraps_long_entries_and_retains_all_guests_at_max_hall_size():
    request = payload("svg")
    request["tables"] = [t.model_dump() for t in generate_custom_tables(80)]
    request["guests"] = [
        dict(request["guests"][0], name=f"Guest {i}", guest_id=f"G{i:03d}",
             current_table_id=f"T{i // 10 + 1}")
        for i in range(800)
    ]
    request["guests"][0].update(name="Ananya " * 9, guest_id="Invite-" + "12345" * 9)
    root = ET.fromstring(export_seating(PlanExportRequest.model_validate(request)).body)
    cards = root.findall(".//*[@data-table]")
    assert len(cards) == 80
    first = "".join(cards[0].itertext()).replace(" ", "")
    assert "Ananya" * 9 in first
    assert "Invite-" + "12345" * 9 in first
    assert "G799" in list(cards[-1].itertext())
    assert int(root.attrib["height"]) > 900


def test_export_after_last_guest_cancels_has_no_tables():
    request = {**payload("csv"), "tables": [], "guests": []}
    csv_response = export_seating(PlanExportRequest.model_validate(request))
    assert len(csv_response.body.decode("utf-8-sig").splitlines()) == 1
    svg_response = export_seating(PlanExportRequest.model_validate({**request, "format": "svg"}))
    assert "0 tables" in svg_response.body.decode()
    assert b"<circle" not in svg_response.body


def test_export_rejects_guests_without_a_valid_table():
    request = payload("csv")
    request["guests"][0]["current_table_id"] = "MISSING"
    try:
        PlanExportRequest.model_validate(request)
    except ValueError:
        pass
    else:
        raise AssertionError("Invalid table assignment was accepted")
    assert lambda_handler({"rawPath": "/seating/export", "body": json.dumps(request)})["statusCode"] == 422
