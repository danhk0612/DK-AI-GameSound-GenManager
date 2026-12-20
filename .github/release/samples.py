"""Render the portable edition's samples on the isolated Windows build runner."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import wave


def render(package, root):
    env = dict(os.environ, LOCALAPPDATA=str(root))
    cli = package / "dk-sound-cli.exe"
    output = package / "Samples"
    output.mkdir(exist_ok=True)

    def run(op, **fields):
        cmd = dict(protocol_version=1, project_id="sample-demo", op=op, **fields)
        process = subprocess.run([cli, "request"], input=json.dumps(cmd).encode(),
                                 capture_output=True, env=env, timeout=25)
        reply = json.loads(process.stdout)
        if not reply["ok"]:
            raise RuntimeError(reply["error"])
        return reply["data"]

    items = []
    for label, preset, ms, hz in [
        ("UI 선택", "click", 180, 820), ("타격", "impact", 550, 620),
        ("마법 발동", "magic", 1500, 784), ("바람", "wind", 6000, 400),
        ("탐험 루프", "loop", 8000, 440),
    ]:
        items.append(dict(type="synth", asset_id=preset, name=label, version_id="take-1",
                          preset=preset, duration_ms=ms, hz=hz, seed=14))
    items[-1].update(bpm=120, notes=[57, 64, 69, 72, 71, 64, 60, 64, 53, 60, 65, 69, 67, 64, 62, 59])
    # Fixed recipe previously designed by Codex. Packaging never invokes a remote service.
    items.append(dict(type="synth", asset_id="codex", name="알림", version_id="take-1",
                      preset="click", duration_ms=400, hz=1320, seed=483721, bpm=180, notes=[84, 88]))
    batch = dict(batch_id="listen", items=items)
    try:
        run("project.create", workspace=str(root), name="청취용 샘플")
        run("studio.submit", **batch)
        for _ in range(60):
            result = run("studio.get", batch_id="listen")
            if result["state"] == "completed":
                break
            time.sleep(0.3)
        else:
            raise RuntimeError(result)
        for i, item in enumerate(items, 1):
            asset = item["asset_id"]
            record = run("asset.file", asset_id=asset, version_id="take-1")
            sample = output / f"{i:02d}-{asset}.wav"
            shutil.copyfile(record["path"], sample)
            with wave.open(str(sample)) as audio:
                assert audio.getframerate() == 24000 and audio.getnframes() == 24 * item["duration_ms"]
                assert any(audio.readframes(audio.getnframes()))
            assert hashlib.sha256(sample.read_bytes()).hexdigest() == record["sha256"]
        recipe = dict(protocol_version=1, op="studio.submit", project_id="sample-demo", **batch)
        (output / "recipes.json").write_text(json.dumps(recipe, ensure_ascii=False, indent=2), encoding="utf-8")
    finally:
        subprocess.run([cli, "shutdown"], env=env, capture_output=True, timeout=15, check=True)


if __name__ == "__main__":
    if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true":
        raise RuntimeError("Requires an isolated Windows Actions runner")
    with tempfile.TemporaryDirectory(prefix="dk-samples-", ignore_cleanup_errors=True) as temp:
        render(Path("artifact").resolve(), Path(temp))
