# Nano Algorithm Simulation Benchmark

- Campaigns: 85 (5 per pin count, 4–20 inputs)
- TPE discovery budget per campaign: 1000
- Seeds: 42–46
- Fixed injected interval: 0.3–3.0 V-equivalent on every input
- A failure occurs only if every input is within its interval simultaneously.
- Simulator returns the firmware's seeded rule immediately; counts exclude physical delays and USB overhead.

## Aggregate by input count

| Inputs | Found | Discovery tests among found campaigns (mean, min–max) | Boundary probes among found campaigns (mean) | Total tests across all campaigns (mean, min–max) |
|---:|---:|---:|---:|---:|
| 4 | 5/5 | 2.0, 1–4 | 62.8 | 64.8, 63–67 |
| 5 | 5/5 | 2.4, 1–5 | 79.0 | 81.4, 79–84 |
| 6 | 5/5 | 2.4, 1–4 | 94.2 | 96.6, 94–98 |
| 7 | 5/5 | 4.4, 1–11 | 111.0 | 115.4, 110–122 |
| 8 | 5/5 | 4.0, 1–10 | 126.4 | 130.4, 126–137 |
| 9 | 5/5 | 4.6, 1–9 | 142.4 | 147.0, 144–153 |
| 10 | 5/5 | 7.8, 1–20 | 157.2 | 165.0, 160–173 |
| 11 | 5/5 | 7.8, 3–18 | 172.4 | 180.2, 172–188 |
| 12 | 5/5 | 11.8, 2–40 | 188.2 | 200.0, 191–224 |
| 13 | 5/5 | 11.6, 2–28 | 204.4 | 216.0, 207–234 |
| 14 | 5/5 | 14.2, 2–40 | 220.2 | 234.4, 223–259 |
| 15 | 5/5 | 8.0, 3–15 | 236.2 | 244.2, 239–250 |
| 16 | 4/5 | 250.2, 3–932 | 250.2 | 600.4, 255–1180 |
| 17 | 5/5 | 16.2, 2–45 | 265.8 | 282.0, 262–309 |
| 18 | 5/5 | 10.8, 4–22 | 283.2 | 294.0, 287–304 |
| 19 | 4/5 | 164.5, 4–587 | 297.5 | 569.6, 301–1000 |
| 20 | 5/5 | 55.0, 24–158 | 311.4 | 366.4, 333–473 |

## Individual campaigns

| Inputs | Seed | Discovery tests | Boundary tests | Total tests | Found? |
|---:|---:|---:|---:|---:|:---:|
| 4 | 42 | 4 | 63 | 67 | yes |
| 4 | 43 | 1 | 62 | 63 | yes |
| 4 | 44 | 1 | 64 | 65 | yes |
| 4 | 45 | 3 | 61 | 64 | yes |
| 4 | 46 | 1 | 64 | 65 | yes |
| 5 | 42 | 4 | 78 | 82 | yes |
| 5 | 43 | 1 | 78 | 79 | yes |
| 5 | 44 | 1 | 80 | 81 | yes |
| 5 | 45 | 5 | 79 | 84 | yes |
| 5 | 46 | 1 | 80 | 81 | yes |
| 6 | 42 | 3 | 94 | 97 | yes |
| 6 | 43 | 1 | 93 | 94 | yes |
| 6 | 44 | 1 | 96 | 97 | yes |
| 6 | 45 | 4 | 94 | 98 | yes |
| 6 | 46 | 3 | 94 | 97 | yes |
| 7 | 42 | 3 | 111 | 114 | yes |
| 7 | 43 | 1 | 109 | 110 | yes |
| 7 | 44 | 1 | 112 | 113 | yes |
| 7 | 45 | 6 | 112 | 118 | yes |
| 7 | 46 | 11 | 111 | 122 | yes |
| 8 | 42 | 3 | 126 | 129 | yes |
| 8 | 43 | 1 | 125 | 126 | yes |
| 8 | 44 | 1 | 128 | 129 | yes |
| 8 | 45 | 5 | 126 | 131 | yes |
| 8 | 46 | 10 | 127 | 137 | yes |
| 9 | 42 | 3 | 142 | 145 | yes |
| 9 | 43 | 7 | 141 | 148 | yes |
| 9 | 44 | 1 | 144 | 145 | yes |
| 9 | 45 | 3 | 141 | 144 | yes |
| 9 | 46 | 9 | 144 | 153 | yes |
| 10 | 42 | 20 | 153 | 173 | yes |
| 10 | 43 | 6 | 160 | 166 | yes |
| 10 | 44 | 1 | 159 | 160 | yes |
| 10 | 45 | 4 | 156 | 160 | yes |
| 10 | 46 | 8 | 158 | 166 | yes |
| 11 | 42 | 18 | 170 | 188 | yes |
| 11 | 43 | 6 | 171 | 177 | yes |
| 11 | 44 | 3 | 169 | 172 | yes |
| 11 | 45 | 4 | 176 | 180 | yes |
| 11 | 46 | 8 | 176 | 184 | yes |
| 12 | 42 | 2 | 189 | 191 | yes |
| 12 | 43 | 6 | 187 | 193 | yes |
| 12 | 44 | 40 | 184 | 224 | yes |
| 12 | 45 | 4 | 189 | 193 | yes |
| 12 | 46 | 7 | 192 | 199 | yes |
| 13 | 42 | 2 | 205 | 207 | yes |
| 13 | 43 | 5 | 204 | 209 | yes |
| 13 | 44 | 16 | 202 | 218 | yes |
| 13 | 45 | 28 | 206 | 234 | yes |
| 13 | 46 | 7 | 205 | 212 | yes |
| 14 | 42 | 2 | 221 | 223 | yes |
| 14 | 43 | 5 | 219 | 224 | yes |
| 14 | 44 | 18 | 219 | 237 | yes |
| 14 | 45 | 40 | 219 | 259 | yes |
| 14 | 46 | 6 | 223 | 229 | yes |
| 15 | 42 | 15 | 235 | 250 | yes |
| 15 | 43 | 5 | 234 | 239 | yes |
| 15 | 44 | 11 | 237 | 248 | yes |
| 15 | 45 | 3 | 236 | 239 | yes |
| 15 | 46 | 6 | 239 | 245 | yes |
| 16 | 42 | 1000 | 0 | 1000 | no |
| 16 | 43 | 42 | 252 | 294 | yes |
| 16 | 44 | 24 | 249 | 273 | yes |
| 16 | 45 | 3 | 252 | 255 | yes |
| 16 | 46 | 932 | 248 | 1180 | yes |
| 17 | 42 | 25 | 267 | 292 | yes |
| 17 | 43 | 4 | 266 | 270 | yes |
| 17 | 44 | 2 | 260 | 262 | yes |
| 17 | 45 | 45 | 264 | 309 | yes |
| 17 | 46 | 5 | 272 | 277 | yes |
| 18 | 42 | 22 | 282 | 304 | yes |
| 18 | 43 | 4 | 283 | 287 | yes |
| 18 | 44 | 14 | 282 | 296 | yes |
| 18 | 45 | 9 | 282 | 291 | yes |
| 18 | 46 | 5 | 287 | 292 | yes |
| 19 | 42 | 41 | 299 | 340 | yes |
| 19 | 43 | 4 | 297 | 301 | yes |
| 19 | 44 | 587 | 296 | 883 | yes |
| 19 | 45 | 26 | 298 | 324 | yes |
| 19 | 46 | 1000 | 0 | 1000 | no |
| 20 | 42 | 27 | 312 | 339 | yes |
| 20 | 43 | 24 | 309 | 333 | yes |
| 20 | 44 | 42 | 312 | 354 | yes |
| 20 | 45 | 158 | 315 | 473 | yes |
| 20 | 46 | 24 | 309 | 333 | yes |

The reported ranges are exactly recoverable here because this software fixture is deterministic and the localizer assumes one axis-aligned contiguous box. This is an algorithm simulation, not measured Nano hardware behavior.

For campaigns that did not find a failure, discovery count equals the 1000-test budget, with zero boundary probes. Discovery and boundary means in the aggregate table are calculated over campaigns that found a failure; total tests include every campaign.
