from unittest import TestCase
import asyncio
from unittest.mock import patch
from urllib.error import URLError

from analysis_model import analyze
from app import GRAPH, app, status, demo_analysis
from diagnosis import diagnose
from integration import Reader, sanitize
from simulator import SCENARIOS, generate
from fastapi import HTTPException
import json


class AtlasTests(TestCase):
    def test_graph(self):
        pins={p["alias"]:p for p in GRAPH["pins"] if p["alias"]}
        self.assertEqual([p["package"] for p in GRAPH["pins"]],list(range(1,33)))
        for i,t,n,ch in [(5,0,9,"B"),(6,0,10,"A"),(9,1,13,"A"),(10,1,14,"B"),(3,2,1,"B"),(11,2,15,"A")]:
            p=pins[f"D{i}"]
            self.assertEqual((p["package"],p["functions"][f"t{t}"]),(n,f"OC{t}{ch}"))
        for i in range(14):
            self.assertIn("portd" if i<8 else "portb",pins[f"D{i}"]["functions"])
        for i in range(8):
            p=pins[f"A{i}"]
            self.assertEqual(p["functions"]["mux"],f"ADC{i}")
            self.assertEqual(p["analog_only"],i>=6)
            self.assertEqual("portc" in p["functions"],i<6)
        for key,aliases in [("spi",("D10","D11","D12","D13")),("twi",("A4","A5")),("uart",("D0","D1"))]:
            self.assertEqual({p["alias"] for p in pins.values() if key in p["functions"]},set(aliases))
        for a,b,_ in GRAPH["links"]:
            self.assertIn(a,GRAPH["blocks"])
            self.assertIn(b,GRAPH["blocks"])

    def test_simulation(self):
        for scenario in SCENARIOS:
            rows=generate(scenario,42)
            self.assertEqual(rows,generate(scenario,42))
            self.assertNotEqual(rows,generate(scenario,43))
            self.assertNotIn(scenario, rows[0].keys())

    def test_posteriors_and_deduplication(self):
        for scenario in ("timer","zero","one","port","bridge","adc","intermittent"):
            rows=generate(scenario,42)
            result=diagnose(rows,True)
            self.assertAlmostEqual(sum(h["probability"] for h in result["ranking"]),1)
            self.assertIn(scenario, [h["id"] for h in result["ranking"][:3]])
            self.assertEqual(result,diagnose(rows+rows,True))

    def test_missing_and_unresolved(self):
        for diagnostic in (diagnose(generate("logic",42),True),diagnose(generate("timer",42),False)):
            self.assertTrue(diagnostic["unresolved"])
            self.assertTrue(all(h["probability"] is None for h in diagnostic["ranking"]))
        self.assertTrue(demo_analysis("logic",42,96)["bayes"]["unresolved"])

    def test_indistinguishable_single_probe(self):
        row=dict(probe="gpio_d8_high",inputs={"D8":3.3},observations={"level_command":1,"level_measured":1})
        result=diagnose([row],True)
        probs={h["id"]:h["probability"] for h in result["ranking"]}
        self.assertEqual(probs["timer"],probs["adc"])
        self.assertEqual(probs["logic"],probs["bridge"])

    def test_single_class(self):
        result=analyze([dict(inputs={"D8":i/30},outcome="PASS") for i in range(60)])
        self.assertNotIn("risk",result)
        self.assertIn("one verdict class",result["status"])

    def test_connection_error_and_get_only(self):
        with patch("integration.urlopen",side_effect=URLError("unavailable")) as call:
            with self.assertRaises(HTTPException) as err:
                status("http://127.0.0.1:8000")
            self.assertEqual(err.exception.status_code,502)
            self.assertIn("/api/health",call.call_args.args[0])

    def test_replay_no_measurement_promotion(self):
        with patch.object(Reader,"get",side_effect=[{"mode":"pi"},{"items":[dict(experiment_id=1,
                outcome="DUT_FAILURE",status="COMPLETED",inputs={"D9":1.5}, observations={"fake":1})]}]) as get:
            result=Reader("http://localhost:8000").results("abc",0)
        self.assertEqual(result["rows"][0]["observations"],{})
        self.assertEqual(get.call_args.kwargs,dict(since_id=0,limit=500))
        self.assertTrue(diagnose(result["rows"])["unresolved"])
        self.assertFalse(list(sanitize([dict(status="TIMEOUT",outcome="DUT_FAILURE")])))

    def test_http_routes(self):
        import httpx

        async def request():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url="http://atlas") as client:
                self.assertEqual((await client.get("/")).status_code,200)
                response=await client.get("/atlas/demo-analysis?scenario=timer&seed=42&count=40")
                result=response.json()
                self.assertEqual(response.status_code,200)
                self.assertTrue(result["ml"]["mixed"])
                self.assertEqual(result["bayes"]["ranking"][0]["id"],"timer")
                self.assertEqual((await client.get("/atlas/demo?seed=-1")).status_code,400)
                rows=[{"id":1,"inputs":{"D9":1.5},"outcome":"DUT_FAILURE","observations":{"fake":1}}]
                response=await client.post("/atlas/analyze",json=rows)
                self.assertIsNone(response.json()["bayes"]["entropy"])
        asyncio.run(request())
