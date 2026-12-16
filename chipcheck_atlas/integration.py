"""Allowlisted, read-only access to the operator-selected ChipCheck backend."""
from urllib.parse import urlencode, quote, urlsplit
from urllib.request import urlopen
import json
import math


def sanitize(rows):
    for row in rows:
        if row.get("status")!="COMPLETED" or row.get("outcome") not in ("PASS","DUT_FAILURE"):
            continue
        inputs = {k:v for k,v in (row.get("inputs") or {}).items()
                  if isinstance(v,(int,float)) and not isinstance(v,bool) and math.isfinite(v)}
        if inputs:
            yield dict(id=row["experiment_id"],inputs=inputs,outcome=row["outcome"],
                       completed_at=row.get("completed_at"),phase=row.get("phase"),
                       duration_ms=row.get("duration_ms"),observations={})


class Reader:
    def __init__(self,url):
        parsed = urlsplit(url.strip())
        if parsed.scheme not in ("http","https") or not parsed.hostname or parsed.username or parsed.query or parsed.fragment:
            raise ValueError("Provide an HTTP(S) backend URL without credentials.")
        self.url=url.strip().rstrip("/")

    def get(self,path,**query):
        with urlopen(self.url+path+("?" + urlencode(query) if query else ""),timeout=5) as response:
            return json.load(response)

    def status(self):
        health=self.get("/api/health")
        try:
            live=self.get("/api/live") if health.get("pi_reachable") else {}
        except OSError:
            live={}
        return dict(health=health,live=live,campaigns=self.get("/api/campaigns")["items"])

    def results(self,cid,since):
        root="/api/campaigns/"+quote(cid,safe="")
        summary=self.get(root)
        rows=[]
        for _ in range(12):
            page=self.get(root+"/results",since_id=since,limit=500)["items"]
            for row in page:
                if row["experiment_id"]<=since:
                    raise ValueError("Campaign results are not ordered by experiment ID.")
                since=row["experiment_id"]
                rows.append(row)
            if len(page)<500:
                break
        return dict(summary=summary,rows=list(sanitize(rows)),cursor=since)
