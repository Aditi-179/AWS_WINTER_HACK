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
