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


def verify(path, expected_slot=2):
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
    # A manual move saves only the differing fields. Resolve the dated overrides
    # against the verified template before inspecting unchanged teacher IDs.
    first, third = [{**row, **edits[row["id"] + "@2026-12-21"]} for row in lessons]
    if (len(edits) != 2 or len(state["absences"]) != 1
            or (first["slot"], first["teacherId"], first["substitutedTeacherId"]) != (1, "t3", "t1")
            or (third["slot"], third["teacherId"]) != (expected_slot, "t1")
            or any(row.get("cancelled") or row.get("parked") or row.get("suspended") for row in (first, third))):
        raise ValueError(f"Expected the free substitute at slot 1 and a move from slot 3 to slot {expected_slot}: {edits}")
    return state


def adb(*args):
    result = subprocess.run(["adb", *map(str, args)], capture_output=True, timeout=35)
    if result.returncode:
        raise RuntimeError(f"adb {args}: {(result.stderr + result.stdout).decode(errors='replace')}")
    return result.stdout.decode(errors="replace").strip()


def shell(*args):
    return adb("shell", *args)


def screen():
    xml = f"/data/local/tmp/parallel-{TAG}.xml"
    for attempt in range(3):
        try:
            dump = shell(f"uiautomator dump {xml} >/dev/null && cat {xml} && rm {xml}")
            break
        except RuntimeError as error:
            if "null root node returned" in str(error) or "could not get idle state" in str(error):
                return []
            # Android may reclaim the one-shot uiautomator process at boot.
            # Retry only reading the hierarchy, never repeat a user gesture.
            if not str(error).rstrip().endswith("Killed") or attempt == 2:
                raise
            time.sleep(1)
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


def save(folder, prefix, expected_slot=2):
    name = prefix + TAG + ".parallel"
    print(f"Saving a separate copy {name} through DocumentsUI", flush=True)
    shell("input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_SHIFT_LEFT", "KEYCODE_S")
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
                return verify(folder / name, expected_slot)
        time.sleep(.4)
    raise RuntimeError(f"No complete archive at {DOWNLOAD}{name}")


def update_original(folder, check_change=False):
    original = folder / SOURCE
    before = original.read_bytes()
    action("S", "Сохранить", "Сохранить файл")
    wait_for("Файл обновлён")
    adb("pull", DOWNLOAD + SOURCE, original)
    if check_change and original.read_bytes() == before:
        raise RuntimeError("Save left the original file untouched")
    verify(original)
    if SOURCE.replace(".parallel", " (1).parallel") in shell("ls", DOWNLOAD).splitlines():
        raise RuntimeError("Save created a second document in Downloads")
    print("Verified ordinary Save updated the original .parallel", flush=True)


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


def move_by_touch(source, destination):
    # Locate the row and period headers in the accessible WebView table.
    wait_for("Пересчёт", "Пересчитать день")
    nodes = screen()

    def center(label):
        node = find(nodes, label)
        if node is None:
            raise RuntimeError(f"No visible timetable header {label}")
        x, y, right, bottom = map(int, re.findall(r"-?\d+", node.get("bounds")))
        return (x + right) // 2, (y + bottom) // 2

    left, row = center("3а")
    start, top = center(str(source))
    end, _ = center(str(destination))
    if not left < min(start, end) or top >= row:
        raise RuntimeError(f"Bad cell bounds {left} {row} {start} {top} {end}")
    shell("input", "swipe", start, row, start, row, 800)
    wait_for("Редактировать урок")
    tap(wait_for("Закрыть", "×"))
    wait_for("Пересчёт", "Пересчитать день")
    print("PASS — stationary long press opened the existing lesson editor")
    print(f"Moving lesson {source} to {destination} by touch")
    shell("input", "tap", start, row)
    time.sleep(.6)
    shell("input", "tap", end, row)
    time.sleep(.6)


def reopen_document(name):
    action("O", "Открыть", "Открыть файл")
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        nodes = screen()
        confirm = find(nodes, "Продолжить без сохранения")
        if confirm is not None:
            tap(confirm)
            continue
        picker = [node for node in nodes if node.get("package", "").endswith(".documentsui")]
        if not picker:
            time.sleep(.35)
            continue
        document = find(picker, name)
        if document is None:
            downloads()
            continue
        tap(document)
        wait_for("Пересчитать день", "Пересчёт")
        print("Opened", name)
        return
    raise RuntimeError(f"DocumentsUI did not open {name}")


def history_action(redo=False):
    names = ("Повторить отменённое действие", "Повторить") if redo else ("Отменить действие", "Отменить")
    button = wait_for(*names)
    if button.get("enabled") != "true":
        raise RuntimeError(f"Disabled history action: {names[0]}")
    tap(button)


def manual_and_reopen(folder):
    # A manually introduced gap must not be silently closed by the optimizer.
    move_by_touch(3, 9)
    history_action()
    history_action(redo=True)
    tap(wait_for("Пересчитать день", "Пересчёт"))
    tap(wait_for("Рассчитать предложения"))
    tap(wait_for("Применить 1 изменений", "Применить 1 изменение"))
    saved = save(folder, "manual", 9)
    print("Verified manual ninth period and one automatic replacement in exported file")
    wait_for("Открыть")
    # Open the original again first so the file read cannot pass via in-memory state.
    for name in (SOURCE, "manual" + TAG + ".parallel"):
        reopen_document(name)
    recalculate(False)
    loaded = save(folder, "reopened", 9)
    for key in ("overrides", "absences", "history", "baseSchedule"):
        if loaded[key] != saved[key]:
            raise ValueError(f"Reopening saved .parallel changed {key}")
    print("PASS — touch edit, apply, explicit SAF reopen, zero repeat proposals, identical saved state")


def check_teacher_room(folder):
    before = verify(folder / SOURCE)
    tap(wait_for("Строки расписания", "Классы"))
    tap(wait_for("Учителя"))
    wait_for("Учитель")
    nodes = screen()
    # Use the actual period and teacher coordinates. Accessibility services
    # can flatten the two controls inside the lesson into one description.
    def bounds(node):
        if node is None:
            raise RuntimeError("Teacher grid header not found")
        return list(map(int, re.findall(r"-?\d+", node.get("bounds"))))

    left, _, right, _ = bounds(find(nodes, "2"))
    _, _, _, first_y = bounds(find(nodes, "Учитель"))
    row_labels = [bounds(n) for n in nodes if any(s.startswith("Учитель 1") for s in labels(n))]
    rows = [box for box in row_labels if box[0] < left and box[1] >= first_y - 2]
    if not rows:
        # The first teacher is the first row under numbered headers.
        _, _, _, first_y = bounds(find(nodes, "2"))
        y = first_y + (right - left) // 2
    else:
        y = (rows[0][1] + rows[0][3]) // 2
    shell("input", "tap", left + (right - left) * 3 // 4, y)
    tap(wait_for("Без кабинета"))
    wait_for("Есть правки")
    history_action()
    update_original(folder)
    undone = verify(folder / SOURCE)
    for key in ("overrides", "absences", "history", "baseSchedule"):
        if undone[key] != before[key]:
            raise RuntimeError(f"Undo did not restore {key} after a room change")
    history_action(redo=True)
    wait_for("Есть правки")
    update_original(folder, check_change=True)
    state = verify(folder / SOURCE)
    changed = state["overrides"]["l3@2026-12-21"]
    if changed.get("roomMode") != "manual" or changed.get("roomId") is not None:
        raise RuntimeError(f"Room edit missed the tapped lesson: {changed}")
    if len(state["history"]) != len(before["history"]) + 1:
        raise RuntimeError("Redo must reapply exactly one room edit")
    print("PASS — Undo, save and verify prior state, Redo, save and verify exactly one change")
    print("PASS — one tap on teacher room, no unintended move, saved in the same file")


def phone_controls():
    # Also runs after the signed upgrade, so this exercises the installed WebView.
    tap(wait_for("Печать"))
    tap(wait_for("Настройки"))
    wait_for("Какие классы", "Какие классы Все классы школы", "Все классы школы")
    tap(wait_for("Лист"))
    tap(wait_for("Сохранить ▾", "Сохранить"))
    wait_for("Сохранить PDF A4")
    wait_for("Сохранить JPEG")
    shell("input", "keyevent", "KEYCODE_BACK")
    wait_for("Печать A4")
    tap(wait_for("Закрыть", "×"))
    wait_for("Пересчёт", "Пересчитать день")
    try:
        shell("wm", "user-rotation", "lock", "1")
        wait_for("Показать панели", "☰ Панели")
        wait_for("Показать день", "Неделя")
        tap(wait_for("Показать панели", "☰ Панели"))
        wait_for("Пересчёт", "Пересчитать день")
    finally:
        shell("wm", "user-rotation", "lock", "0")
    wait_for("Показать неделю", "День")
    wait_for("Файл сохранён")
    print("PASS — preview, print settings, format menu, Back, landscape week, panels and portrait day")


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
    wait_for("Открыть файл", "Открыть", timeout=35)
    reopen_document(SOURCE)
    if "--manual-reopen" in sys.argv:
        return manual_and_reopen(folder)
    recalculate(True)
    update_original(folder, check_change=True)
    save(folder, "out")
    print("Checking recovery after force-stop", flush=True)
    shell("am", "force-stop", APP)
    shell("am", "start", "-W", "-n", APP + "/.MainActivity")
    recalculate(False)
    update_original(folder)
    save(folder, "restored")
    print("PASS — SAF open, replacement, move, export, recovery and repeat calculation")
    phone_controls()
    check_teacher_room(folder)
    before = verify(folder / SOURCE)
    wait_for("9")
    tap(wait_for("Файлы"))
    tap(wait_for("Настройки школы"))
    tap(wait_for("Увеличить число уроков", "+"))
    tap(wait_for("Применить"))
    tap(wait_for("Расписание"))
    wait_for("10")
    update_original(folder, check_change=True)
    after = verify(folder / SOURCE)
    if (after["meta"]["daysPerWeek"], after["meta"]["lessonsPerDay"]) != (5, 10):
        raise ValueError("School settings were not saved in the open document")
    for key in ("baseSchedule", "absences", "overrides", "teachers"):
        if before[key] != after[key]:
            raise ValueError("Changing school settings modified " + key)
    print("PASS — default nine periods, edit grid and save without changing lessons")


if __name__ == "__main__":
    try:
        with tempfile.TemporaryDirectory() as tmp:
            run(Path(tmp))
    except Exception as error:
        print(f"FAIL — {error}", file=sys.stderr)
        try:
            print("Visible:", [s for n in screen() for s in labels(n) if s][-80:], file=sys.stderr)
            print(adb("logcat", "-d", "-t", "80", "AndroidRuntime:E", "chromium:I", "*:S"),
                  file=sys.stderr)
        except Exception as detail:
            print(f"Diagnostics failed: {detail}", file=sys.stderr)
        sys.exit(1)
