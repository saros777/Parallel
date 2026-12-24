#!/usr/bin/env python3
"""ANDROID_SERIAL=emulator-5554 python3 android/test_emulator.py
Use an unlocked, English API 34 AOSP emulator with a fresh ru.parallel.school install.
"""
import json
import re
import subprocess
import sys
import tempfile
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

APP = "ru.parallel.school"
DOWNLOAD = "/sdcard/Download/"
TAG = uuid.uuid4().hex[:6]
SOURCE = f"in{TAG}.parallel"
MANIFEST = {"format": "parallel-schedule", "version": 1}
LESSONS = [dict(id=f"l{i}", classId="c1", subjectId="s1", teacherId="t1",
                courseId="course1", roomId="r1", slot=i, date="2026-12-21") for i in (1, 3)]


def fixture(path):
    state = dict(
        meta=dict(schemaVersion="1.0", academicYear="2026-2027", projectName="Test" + TAG,
                  school="Тест", subjectCatalogRevision=2),
        classes=[dict(id="c1", name="3а", grade=3)],
        subjects=[dict(id="s1", name="Литература", abbreviation="Лит.")],
        teachers=[dict(id="t1", name="Учитель 1")], rooms=[dict(id="r1", name="15")],
        teacherSubjects=[dict(teacherId="t1", subjectId="s1")],
        courses=[dict(id="course1", classId="c1", teacherId="t1", subjectId="s1",
                      weeklyCount=2, weeklyHours=2, length=1)],
        lessons=[], calendar=[], periods=[], calls=[], groups=[], extraLessons=[],
        absences=[], overrides={}, history=[], preferences={"studioSuspensions": True},
        baseSchedule=dict(week="2026-12-21", lessons=LESSONS))
    state["preferences"]["studioViewState"] = dict(
        period="weeks", axis="classes", date="2026-12-21")
    state["absences"] = [dict(id="a1", teacherId="t1", startDate="2026-12-21",
                              endDate="2026-12-21", startSlot=1, endSlot=1, reason="Больничный")]
    # t2 is qualified but unavailable at slot 1, t3 is free.
    for number, slots in ((2, [2]), (3, [1])):
        teacher = f"t{number}"
        state["teachers"].append(dict(id=teacher, name=f"Учитель {number}",
                                      availability={"1": slots}, maxDailyLessons=1))
        state["courses"].append(dict(state["courses"][0], id=f"course{number}",
                                     teacherId=teacher, weeklyCount=1, weeklyHours=1))
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(MANIFEST))
        archive.writestr("state.json", json.dumps(state, ensure_ascii=False))


def verify(path):
    with zipfile.ZipFile(path) as archive:
        if sorted(archive.namelist()) != ["manifest.json", "state.json"] or json.loads(
                archive.read("manifest.json")) != MANIFEST:
            raise ValueError("Invalid .parallel archive or manifest")
        state = json.loads(archive.read("state.json"))
    lessons = sorted(state["baseSchedule"]["lessons"], key=lambda row: row["slot"])
    if (state["meta"]["projectName"] != "Test" + TAG or state["classes"][0]["name"] != "3а"
            or [{k: row.get(k) for k in LESSONS[0]} for row in lessons] != LESSONS):
        raise ValueError("Project, class or base lessons changed during round trip")
    edits = state["overrides"]
    first, third = edits["l1@2026-12-21"], edits["l3@2026-12-21"]
    if (len(edits) != 2 or len(state["absences"]) != 1
            or (first["slot"], first["teacherId"], first["substitutedTeacherId"]) != (1, "t3", "t1")
            or (third["slot"], third["teacherId"]) != (2, "t1")
            or any(row.get("cancelled") or row.get("suspended") for row in edits.values())):
        raise ValueError("Expected the free substitute at slot 1 and a move from slot 3 to slot 2")


def adb(*args):
    result = subprocess.run(["adb", *map(str, args)], capture_output=True, timeout=35)
    if result.returncode:
        raise RuntimeError(f"adb {args}: {(result.stderr + result.stdout).decode(errors='replace')}")
    return result.stdout.decode(errors="replace").strip()


def shell(*args):
    return adb("shell", *args)


def screen():
    xml = f"/data/local/tmp/parallel-{TAG}.xml"
    dump = shell(f"uiautomator dump {xml} >/dev/null && cat {xml} && rm {xml}")
    if "<hierarchy" not in dump:
        return []
    return list(ET.fromstring(dump[dump.index("<hierarchy"):]).iter("node"))


def labels(node):
    return [node.get(k, "").strip() for k in ("text", "content-desc")]


def find(nodes, *names):
    for node in nodes:
        if any(s.casefold() == name.casefold() for s in labels(node) for name in names):
            return node
    return None


def wait_for(*names, timeout=20):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        node = find(screen(), *names)
        if node is not None:
            return node
        time.sleep(.35)
    raise RuntimeError(f"Timed out waiting for {names}")


def tap(node):
    x, y, right, bottom = map(int, re.findall(r"-?\d+", node.get("bounds")))
    shell("input", "tap", (x + right) // 2, (y + bottom) // 2)


def action(key, *names):
    try:
        tap(wait_for(*names, timeout=9))
    except RuntimeError:
        # Some WebView providers expose only a single accessibility node.
        if not any(n.get("package") == APP for n in screen()):
            raise
        print(f"Using editor shortcut Ctrl+{key}")
        shell("input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_" + key)


def downloads():
    nodes = screen()
    if find(nodes, "Downloads") is not None:
        if find(nodes, "Show roots", "Open navigation drawer") is not None:
            return  # Downloads is already the current folder in the toolbar.
    else:
        tap(wait_for("Show roots", "Open navigation drawer"))
    tap(wait_for("Downloads"))


def save(folder, prefix):
    name = prefix + TAG + ".parallel"
    print(f"Saving {name} through DocumentsUI", flush=True)
    action("S", "Сохранить", "Сохранить файл")
    wait_for("Save")
    downloads()
    wait_for("Save")
    field = next((n for n in screen() if n.get("class") == "android.widget.EditText"), None)
    if field is None:
        raise RuntimeError("Missing DocumentsUI filename field")
    tap(field)
    shell("input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_A")
    shell("input", "text", name)
    wait_for(name)
    tap(wait_for("Save"))
    for _ in range(40):
        if name in shell("ls", DOWNLOAD).splitlines():
            adb("pull", DOWNLOAD + name, folder / name)
            if zipfile.is_zipfile(folder / name):
                verify(folder / name)
                return
        time.sleep(.4)
    raise RuntimeError(f"No complete archive at {DOWNLOAD}{name}")


def recalculate(first_run):
    tap(wait_for("Пересчитать день", "Пересчёт"))
    tap(wait_for("Рассчитать предложения"))
    if first_run:
        tap(wait_for("Применить 2 изменений", "Применить 2 изменения"))
        print("Applied two proposed changes", flush=True)
    else:
        wait_for("Изменений не предложено.")
        tap(wait_for("Не применять"))
        print("No changes proposed after recovery", flush=True)


def run(folder):
    emulator = any(shell("getprop", key) == "1" for key in ("ro.boot.qemu", "ro.kernel.qemu"))
    if not emulator or shell("getprop", "ro.build.version.sdk") != "34":
        raise RuntimeError("Select an API 34 emulator via ANDROID_SERIAL")
    fixture(folder / SOURCE)
    adb("push", folder / SOURCE, DOWNLOAD + SOURCE)
    shell("am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
          "-d", "file://" + DOWNLOAD + SOURCE)
    print(f"Launching and opening {SOURCE}", flush=True)
    shell("am", "start", "-W", "-n", APP + "/.MainActivity")
    action("O", "Открыть файл", "Открыть")
    wait_for(SOURCE, "Show roots", "Open navigation drawer", "Downloads")
    if find(screen(), SOURCE) is None:
        downloads()
    tap(wait_for(SOURCE))
    recalculate(True)
    save(folder, "out")
    print("Checking recovery after force-stop", flush=True)
    shell("am", "force-stop", APP)
    shell("am", "start", "-W", "-n", APP + "/.MainActivity")
    recalculate(False)
    save(folder, "restored")
    print("PASS — SAF open, replacement, move, export, recovery and repeat calculation")


if __name__ == "__main__":
    try:
        with tempfile.TemporaryDirectory() as tmp:
            run(Path(tmp))
    except Exception as error:
        print(f"FAIL — {error}", file=sys.stderr)
        try:
            print("Visible:", [s for n in screen() for s in labels(n) if s][:80], file=sys.stderr)
            print(adb("logcat", "-d", "-t", "80", "AndroidRuntime:E", "chromium:I", "*:S"),
                  file=sys.stderr)
        except Exception as detail:
            print(f"Diagnostics failed: {detail}", file=sys.stderr)
        sys.exit(1)
