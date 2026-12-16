"""HTTP smoke test using a disposable read-only ChipCheck schema fixture."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit, parse_qs, urlencode
from urllib.request import urlopen

summary={"campaign_id":"fixture","status":"completed","mode":"pi"}
rows=[dict(experiment_id=i,status="COMPLETED",outcome="PASS" if i<9 else "DUT_FAILURE",
           inputs={"D2":i/10,"D3":(i%7)/10},completed_at="2025-01-01T00:00:00Z")
      for i in range(20)]
hits=[]


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        parts=urlsplit(self.path)
        hits.append(parts.path)
        payload={
            "/api/health":{"status":"ok","pi_reachable":True,"device_connected":True},
            "/api/live":{"device_connected":True,"pi_reachable":True,"live_state":{"status":"IDLE"}},
            "/api/campaigns":{"items":[summary]},
            "/api/campaigns/fixture":summary,
            "/api/campaigns/fixture/results":{"items":[r for r in rows if
                r["experiment_id"]>int(parse_qs(parts.query).get("since_id",["-1"])[0])]},
        }[parts.path]
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())


def smoke():
    with ThreadingHTTPServer(("127.0.0.1",0),Fixture) as server:
        t=Thread(target=server.serve_forever,daemon=True)
        t.start()
        try:
            url=f"http://127.0.0.1:{server.server_port}"
            base="http://127.0.0.1:8502"
            for path in ("/","/style.css","/atlas.js","/atlas/architecture"):
                with urlopen(base+path,timeout=10) as response:
                    assert response.status==200 and response.read()
            for endpoint, args in [("status",{"url":url}),("results",{"url":url,"cid":"fixture","since":15})]:
                with urlopen(base+"/atlas/"+endpoint+"?"+urlencode(args),timeout=10) as response:
                    body=json.load(response)
                    if endpoint=="status":
                        assert body["live"]["device_connected"]
                    else:
                        assert [r["id"] for r in body["rows"]]==[16,17,18,19]
                        assert all(not r["observations"] for r in body["rows"])
            assert len(hits)==5
            print("Atlas production HTTP + ChipCheck read-only mock fixture passed")
        finally:
            server.shutdown()
            t.join()


if __name__=="__main__":
    smoke()
