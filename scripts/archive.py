"""Create and verify an allowlisted source release using the Python 3 standard library."""
import hashlib
import os
from pathlib import Path
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "release" / "Sweatshop-source.zip"
GROUPS = {
    "": (
        ".gitignore .prettierrc package.json package-lock.json README.md AGENTS.md "
        "ARCHITECTURE.md INSTALLATION.md PROGRESS.md TESTING.md"
    ),
    "desktop": "icon.cjs main.cjs preload.cjs local-model.cjs offline.cjs photos.cjs voice.cjs game.cjs share.cjs window-picker.cjs window-picker.html browser.cjs",
    "native": "LocalReply.swift WindowPicker.m",
    "server": (
        "frames.mjs result-stats.mjs tool-images.mjs "
        "codex.mjs collector.mjs control.mjs events.mjs files.mjs gemini.mjs "
        "discovery.mjs live-claude.mjs live-codex.mjs live-gemini.mjs monitor.mjs preview.mjs index.mjs relay.mjs setup.mjs start.mjs store.mjs speech.mjs"
    ),
    "web": (
        "activity-screen.css activity-screen.js arcade.css arcade.js desk-address.js desk-browser.css desk-browser.js share.js workview.js report-still.js window-still.js "
        "breaks.js lounge.js preferences.js tabs.js api.js areas.css areas.js characters.js demo.js details.js format.js index.html "
        "desk.js entrance3d.js management.css manager.js orders.js voice.js "
        "chatter.js executive.js office.css palace.js patrol.js personality.js inventory.js inventory.css photos.js props2d.js props3d.js "
        "leaderboard.css leaderboard.js monitor.js monitor.css chat.js office-chat.js speech.js public.css logo.svg main.js office2d.js setup.js sprites.js studio.js styles.css view3d.js world.js"
    ),
    "scripts": (
        "browser-qa.mjs share-smoke.mjs share-video-smoke.mjs share-launch-check.mjs share-system-smoke.mjs build-window-picker.mjs workview-qa.mjs snapshot-expiry-qa.mjs "
        "archive.py build.mjs build-local-model.mjs fetch-offline.mjs public-qa.mjs cli-checks.mjs codex-desktop-check.mjs codex-queue-check.mjs "
        "desktop-smoke.mjs diagrams.mjs gemini-sdk-check.mjs live-desktop.mjs observe.mjs "
        "office-qa.mjs gear-qa.mjs gear-previews.mjs commands-qa.mjs desks-qa.mjs desk-views-qa.mjs "
        "live-fixtures.mjs live-qa.mjs monitor-qa.mjs package.mjs qa.mjs rounds-qa.mjs tour.mjs"
    ),
    "test": (
        "activity-screen.test.mjs browser-native.test.mjs desk-address.test.mjs edit-preview.test.mjs frames.test.mjs "
        "result-stats.test.mjs share.test.mjs window-still.test.mjs tool-images.test.mjs "
        "breaks.test.mjs game.test.mjs tabs.test.mjs areas.test.mjs bridge.test.mjs characters.test.mjs codex.test.mjs control.test.mjs "
        "entrance3d.test.mjs orders.test.mjs voice.test.mjs "
        "live-speech.test.mjs patrol.test.mjs personality.test.mjs photos.test.mjs props2d.test.mjs props3d.test.mjs "
        "chat.test.mjs office-chat.test.mjs speech.test.mjs local-model.test.mjs offline.test.mjs monitor.test.mjs monitor-scanners.test.mjs preview.test.mjs "
        "crown.test.mjs discovery.test.mjs live-claude.test.mjs live-codex.test.mjs live-gemini.test.mjs "
        "events.test.mjs gemini.test.mjs store.test.mjs view3d.test.mjs world.test.mjs"
    ),
    "docs": "CODEX.md Qwen-LICENSE.txt contract.md scene.md",
    "docs/reports": " ".join(f"{i:02}.md" for i in range(1, 11)),
    "release": (
        "Executive-desk.png Executive-browser.png Inbox-Dash.png Worker-activity.png Worker-edit.png Worker-image.png "
        "Break-patrol.png Summon-tabs.png Manager.png Agent-talk.png Your-desk.png Desks-3D.png Ellis-actions.png Throne-room.png Reaction.png Whip.png Inventory.png Selfie.png Pixel-selfie.png Photo-album.png "
        "Public-chat.png Private-chat.png Monitor.png Local-chat.png Leaderboard.png Live.png "
        "Architecture.pdf Office.png Overview.png Walkthrough.png Office-tour.mp4"
    ),
}


def write_archive():
    paths = sorted(Path(folder) / name for folder, group in GROUPS.items() for name in group.split())
    OUTPUT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT.parent) as temp:
        draft = Path(temp) / OUTPUT.name
        with ZipFile(draft, "w", compression=ZIP_DEFLATED, compresslevel=8) as bundle:
            for path in paths:
                full = ROOT / path
                if not full.is_file() or full.is_symlink() or full.resolve() != full:
                    raise ValueError("Expected a regular file at " + str(path))
                entry = ZipInfo("Sweatshop/" + path.as_posix(), date_time=(2026, 12, 29, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                bundle.writestr(entry, full.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=8)
        with ZipFile(draft) as bundle:
            if len(bundle.infolist()) != len(paths) or bundle.testzip() is not None:
                raise ValueError("Corrupt source release")
            for path in paths:
                if bundle.read("Sweatshop/" + path.as_posix()) != (ROOT / path).read_bytes():
                    raise ValueError("Source file changed while archiving " + str(path))
        os.replace(draft, OUTPUT)
    checksum = hashlib.sha256(OUTPUT.read_bytes()).hexdigest()
    Path(str(OUTPUT) + ".sha256").write_text(checksum + "  " + OUTPUT.name + "\n", encoding="utf-8")
    print(f"{OUTPUT.name} verified with {len(paths)} files, including 10 specialist reports")


if __name__ == "__main__":
    write_archive()
