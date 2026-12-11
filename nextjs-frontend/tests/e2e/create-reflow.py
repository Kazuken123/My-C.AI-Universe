"""Playwright responsive reflow check for Character Studio (/create).

Verifies WCAG 2.2 SC 1.4.10 Reflow across 320x568, 390x844, and 768x1024
viewports in both idle and loading ("Synthesizing..." / "Ingesting...") states.

Usage:
    python nextjs-frontend/tests/e2e/create-reflow.py --base-url http://127.0.0.1:3001
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from playwright.sync_api import sync_playwright

VIEWPORTS = [
    ("320x568", 320, 568),
    ("390x844", 390, 844),
    ("768x1024", 768, 1024),
]


def assert_reflow(page, viewport_label: str, state_label: str, expected_buttons: list[str]) -> dict:
    metrics = page.evaluate(
        """() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
        })"""
    )
    assert metrics["scrollWidth"] <= metrics["innerWidth"], (
        f"[{viewport_label} {state_label}] Horizontal overflow detected: "
        f"scrollWidth={metrics['scrollWidth']} > innerWidth={metrics['innerWidth']}"
    )

    button_boxes = {}
    for label in expected_buttons:
        btn = page.get_by_role("button", name=label, exact=True)
        btn.wait_for(state="visible", timeout=5000)
        box = btn.bounding_box()
        assert box is not None, f"[{viewport_label} {state_label}] Missing bounding box for button '{label}'"
        right_edge = box["x"] + box["width"]
        assert box["x"] >= 0, (
            f"[{viewport_label} {state_label}] Button '{label}' clipped on left: x={box['x']}"
        )
        assert right_edge <= metrics["innerWidth"] + 0.5, (
            f"[{viewport_label} {state_label}] Button '{label}' overflows right edge: "
            f"right={right_edge} > innerWidth={metrics['innerWidth']}"
        )
        button_boxes[label] = {
            "x": round(box["x"], 2),
            "y": round(box["y"], 2),
            "width": round(box["width"], 2),
            "height": round(box["height"], 2),
            "right": round(right_edge, 2),
        }

    return {
        "viewport": viewport_label,
        "state": state_label,
        "scrollWidth": metrics["scrollWidth"],
        "innerWidth": metrics["innerWidth"],
        "buttons": button_boxes,
    }


def run_checks(base_url: str, screenshot_dir: str | None) -> list[dict]:
    results: list[dict] = []
    target_url = f"{base_url.rstrip('/')}/create"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            for label, width, height in VIEWPORTS:
                context = browser.new_context(viewport={"width": width, "height": height})
                page = context.new_page()

                pending_routes = []

                def handle_generate(route):
                    pending_routes.append((route, {"name": "Test Alchemist"}))

                def handle_wiki(route):
                    pending_routes.append((route, {"character": {"name": "Canon Hero"}}))

                page.route("**/api/character/generate", handle_generate)
                page.route("**/api/character/parse-wiki", handle_wiki)

                page.goto(target_url, wait_until="networkidle")
                page.get_by_role("heading", name="Start from a concept").wait_for(state="visible", timeout=15000)

                # 1. Idle state check
                results.append(assert_reflow(page, label, "idle", ["Generate", "Ingest Lore"]))
                if screenshot_dir:
                    os.makedirs(screenshot_dir, exist_ok=True)
                    page.screenshot(
                        path=os.path.join(screenshot_dir, f"create-{label}-idle.png"),
                        full_page=False,
                    )

                # 2. Loading state check ("Synthesizing..." & "Ingesting...")
                concept_input = page.get_by_placeholder(
                    "e.g. Rogue alchemist seeking redemption in neon Tokyo"
                )
                wiki_input = page.get_by_placeholder("https://fandom.com/wiki/...")
                concept_input.fill("Rogue alchemist seeking redemption in neon Tokyo")
                wiki_input.fill("https://fandom.com/wiki/Makise_Kurisu")

                page.get_by_role("button", name="Generate", exact=True).click()
                page.get_by_role("button", name="Ingest Lore", exact=True).click()

                page.get_by_role("button", name="Synthesizing...", exact=True).wait_for(state="visible", timeout=5000)
                page.get_by_role("button", name="Ingesting...", exact=True).wait_for(state="visible", timeout=5000)

                results.append(
                    assert_reflow(page, label, "loading", ["Synthesizing...", "Ingesting..."])
                )
                if screenshot_dir and label in ("320x568", "768x1024"):
                    page.screenshot(
                        path=os.path.join(screenshot_dir, f"create-{label}-loading.png"),
                        full_page=False,
                    )

                for route, payload in pending_routes:
                    route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps(payload),
                    )
                context.close()
        finally:
            browser.close()

    return results


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify /create responsive reflow with Playwright.")
    parser.add_argument("--base-url", default="http://127.0.0.1:3001", help="Running Next.js app URL")
    parser.add_argument("--screenshot-dir", default=None, help="Optional directory to save verification PNGs")
    args = parser.parse_args()

    results = run_checks(args.base_url, args.screenshot_dir)
    print(json.dumps(results, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
