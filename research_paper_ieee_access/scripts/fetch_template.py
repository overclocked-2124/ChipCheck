"""Restore the verified official IEEE Access template files beside the entry points."""
import hashlib
import io
from pathlib import Path
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
URL = "https://ieeeaccess.ieee.org/wp-content/uploads/2026/05/ACCESS_latex_template_20260513-1-1.zip"
DIGEST = "60c7efc9db8ac9e8bdb31c550ad4e03cb6f258a878ececc0bc690b6203e45a67"
names = set((ROOT / "scripts/template_files.txt").read_text().splitlines())
with urllib.request.urlopen(URL, timeout=60) as response:
    data = response.read()
if hashlib.sha256(data).hexdigest() != DIGEST:
    raise ValueError("Archive differs from the reviewed publisher release")
with zipfile.ZipFile(io.BytesIO(data)) as archive:
    members = {Path(i.filename).name: i for i in archive.infolist()
               if Path(i.filename).name in names and "__MACOSX" not in i.filename}
    if members.keys() != names:
        raise ValueError("Required template members missing")
    for name, member in members.items():
        (ROOT / name).write_bytes(archive.read(member))

