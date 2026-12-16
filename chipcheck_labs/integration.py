"""Read-only adapter. Existing API has no lease shared by manual and campaign calls."""
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import urlopen
import json
import math

LIVE_DISABLED = ("Live testing is disabled. The existing manual-test API cannot reserve "
                 "the bench across a sequence, and other clients can change the output pin.")


class Backend:
    def __init__(self, url="http://127.0.0.1:8000"):
        self.url = url.strip().rstrip("/")
        parsed = urlsplit(self.url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.query or parsed.fragment or parsed.username:
            raise ValueError("Enter an HTTP(S) backend base URL.")

    def get(self, path, **query):
        suffix = "?" + urlencode(query) if query else ""
        with urlopen(self.url + path + suffix, timeout=5) as response:
            return json.load(response)

    def health(self):
        return self.get("/api/health")

    def live(self):
        return self.get("/api/live")

    def campaigns(self):
        return self.get("/api/campaigns")["items"]

    def results(self, campaign_id):
        path = "/api/campaigns/" + quote(campaign_id, safe="") + "/results"
        cursor = -1
        while True:
            page = self.get(path, since_id=cursor, limit=500)["items"]
            for row in page:
                if row["experiment_id"] <= cursor:
                    raise ValueError("Backend returned unordered or duplicate experiment IDs.")
                cursor = row["experiment_id"]
                yield row
            if len(page) < 500:
                break


def valid_records(rows, pins):
    for row in rows:
        if row.get("status") != "COMPLETED" or row.get("outcome") not in ("PASS", "DUT_FAILURE"):
            continue
        inputs = row.get("inputs") or {}
        if all(isinstance(inputs.get(p), (int, float)) and not isinstance(inputs[p], bool)
               and math.isfinite(inputs[p]) for p in pins):
            yield inputs, row["outcome"] == "DUT_FAILURE"
