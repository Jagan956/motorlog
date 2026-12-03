"""Classify a certificate and locate source words, or render one requested page."""
import csv
import datetime as dt
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import warnings
import xml.etree.ElementTree as ET

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 6 * 1024 * 1024
READ_PAGES = 3
Image.MAX_IMAGE_PIXELS = 24_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
VERSION = 2


class DocumentError(Exception):
    pass


def limit_resources():
    if sys.platform.startswith("linux"):
        import resource
        for kind, limit in [(resource.RLIMIT_AS, 850 * 1024**2),
                            (resource.RLIMIT_FSIZE, 32 * 1024**2), (resource.RLIMIT_CPU, 38)]:
            _, hard = resource.getrlimit(kind)
            resource.setrlimit(kind, (min(limit, hard) if hard != resource.RLIM_INFINITY else limit, hard))


def run(args, timeout):
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout,
                          env={**os.environ, "OMP_THREAD_LIMIT": "1", "LC_ALL": "C"})


def page_count(source):
    info = run(["pdfinfo", str(source)], 6)
    match = re.search(rb"^Pages:\s+(\d+)", info.stdout, re.M)
    if info.returncode or not match or int(match[1]) < 1:
        raise DocumentError("The PDF could not be opened. Upload an unlocked PDF or a photo of its summary page.")
    return int(match[1])


def picture(source, page, folder, scale):
    if isinstance(source, Path):
        prefix = folder / "render"
        output = prefix.with_suffix(".png")
        output.unlink(missing_ok=True)
        result = run(["pdftocairo", "-cropbox", "-f", str(page), "-l", str(page), "-singlefile",
                      "-scale-to", str(scale), "-png", str(source), str(prefix)], 12)
        if result.returncode or not output.exists():
            raise DocumentError("This page could not be opened. Try a photo of the policy summary.")
        image_source = output
    else:
        image_source = io.BytesIO(source)
    with Image.open(image_source) as original:
        if original.width * original.height > Image.MAX_IMAGE_PIXELS:
            raise DocumentError("Resize the image to 24 megapixels or less.")
        original.draft("RGB", (scale, scale))
        original.thumbnail((scale, scale))
        oriented = ImageOps.exif_transpose(original)
        if oriented.mode in ("RGBA", "LA") or "transparency" in oriented.info:
            rgba = oriented.convert("RGBA")
            white = Image.new("RGB", rgba.size, "white")
            white.paste(rgba, mask=rgba.getchannel("A"))
            return white
        return oriented.convert("RGB")


def pdf_lines(source, pages, first=1):
    # Word coordinates follow the displayed rotation. Poppler reports the page
    # dimensions before rotation, so a quarter-turn exchanges the two axes.
    info = run(["pdfinfo", "-box", "-f", str(first), "-l", str(pages), str(source)], 6)
    rotated = {int(p) for p, rot in re.findall(rb"Page\s+(\d+)\s+rot:\s+(-?\d+)", info.stdout)
               if int(rot) % 180}
    output = source.with_suffix(".xhtml")
    result = run(["pdftotext", "-cropbox", "-bbox-layout", "-f", str(first), "-l", str(pages),
                  "-enc", "UTF-8", str(source), str(output)], 8)
    if result.returncode or not output.exists() or output.stat().st_size > 3500000:
        return {}
    try:
        root = ET.parse(output).getroot()
    except ET.ParseError:
        return {}
    found = {}
    for index, element in enumerate(root.findall(".//{*}page"), first):
        width, height = float(element.get("width")), float(element.get("height"))
        if index in rotated:
            width, height = height, width
        if width <= 0 or height <= 0:
            continue
        lines = []
        for line in element.findall(".//{*}line"):
            words = []
            for word in line.findall("{*}word"):
                if word.text:
                    bounds = [float(word.get(k)) / size for k, size in
                              zip(("xMin", "yMin", "xMax", "yMax"), (width, height, width, height))]
                    words.append((word.text, bounds, None))
            if words:
                lines.append(words)
        found[index] = lines
    return found


def image_lines(source, index, folder):
    page = picture(source, index, folder, 1850)
    path = folder / "ocr.png"
    ImageOps.autocontrast(page.convert("L")).save(path)
    result = run(["tesseract", str(path), "stdout", "-l", "eng", "--oem", "1", "--psm", "3", "tsv"], 16)
    if result.returncode:
        raise DocumentError("The page could not be read. Try a clearer copy of the motor insurance summary.")
    rows = csv.DictReader(io.StringIO(result.stdout.decode("utf-8", "replace")), delimiter="\t", quoting=csv.QUOTE_NONE)
    lines = {}
    for row in rows:
        if row.get("level") != "5" or not (row.get("text") or "").strip():
            continue
        x, y, w, h = (int(row[k]) for k in ("left", "top", "width", "height"))
        key = tuple(row[k] for k in ("block_num", "par_num", "line_num"))
        lines.setdefault(key, []).append((row["text"].strip(), [x/page.width, y/page.height,
                                      (x+w)/page.width, (y+h)/page.height], float(row["conf"])))
    return list(lines.values())


def iso_date(value):
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d-%b-%Y", "%d-%B-%Y"):
        try:
            return dt.datetime.strptime(re.sub(r"[./]", "-", value), fmt).date().isoformat()
        except ValueError:
            pass
    return None


SEP = r"[ \t]*(?:[:#|–-][ \t]*)?"
DATE = r"(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.](?:\d{1,2}|[A-Za-z]{3,9})[-/.]\d{4})\b"
PATTERNS = {
    "number": r"\bpolicy\s*(?:no\b\.?|number\b|id\b)" + SEP + r"([A-Z0-9][A-Z0-9./_-]{2,78})",
    "insurer": r"^(?:name of insurer|insurance company(?: name)?|insurer(?: name)?)\b" + SEP + r"([^|:]{2,120})$",
    "plate": r"\b([A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{1,3}[ -]?\d{4}|\d{2}[ -]?BH[ -]?\d{4}[ -]?[A-Z]{1,2})\b",
    "starts": r"\b(?:valid(?:ity)? from|start date|inception date|coverage start|from)\b" + SEP + DATE,
    "ends": r"\b(?:valid (?:to|until)|expiry date|date of expiry|end date|coverage end|to)\b" + SEP + DATE,
    "premium": r"\b(?:total (?:policy )?premium(?: payable)?|gross premium|premium paid|net premium|premium payable)\b"
               + SEP + r"(?:(?:INR|Rs\.?|₹)\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)(?![\d.])",
}
INSURANCE = r"\b(?:insur(?:ance|er|ed)|policy (?:schedule|certificate)|liability only policy)\b"
MOTOR = (r"\b(?:two[ -]?wheeler|motor[ -]?(?:cycle|vehicle|car|policy|insurance)|motor\b|bike|scooter|"
         r"private car|commercial vehicle|vehicle (?:registration|class|no|number)|registration (?:mark|no|number)|"
         r"chassis (?:no|number)|engine (?:no|number)|own damage|IDV)\b")
ACADEMIC_TITLE = (r"\b(?:mark[ -]?sheets?|marks?\s+(?:memo(?:randum)?|statement)|memorandum of marks|"
                  r"statement of (?:marks|grades)|grade (?:sheet|card)|report card|(?:higher|senior) secondary "
                  r"(?:school )?(?:certificate|exam(?:ination)?)|board of (?:intermediate|secondary|higher secondary) education|"
                  r"(?:intermediate|school certificate) public examination)\b")
SCHOOL = [r"\b(?:class|standard|grade)\s*(?:xii|12(?:th)?|xi|10(?:th)?|x)\b",
          r"\b(?:cbse|cisce|bieap|board of education|hall ticket|roll (?:no|number))\b",
          r"\b(?:physics|chemistry|mathematics|biology|subject code)\b",
          r"\b(?:marks obtained|maximum marks|total marks|grade points?|scholastic|passed|examination)\b"]


def word_box(words):
    bounds = [w[1] for w in words]
    left, top, right, bottom = [max(0, min(1, op(b[i] for b in bounds))) for i, op in
                                enumerate((min, min, max, max))]
    return [round(n, 6) for n in (left, top, max(0, right-left), max(0, bottom-top))]


COVER_LABELS = {"own_damage": r"\b(?:own[ -]damage|OD cover)\b",
                "third_party": r"\b(?:third[ -]party|act liability|TP cover)\b",
                "personal_accident": r"\bpersonal accident\b"}


def cover_dates(lines, page):
    result = []
    for words in lines:
        text = " ".join(w[0] for w in words)
        kinds = [k for k, pattern in COVER_LABELS.items() if re.search(pattern, text, re.I)]
        dates = list(re.finditer(DATE, text, re.I))
        if len(kinds) != 1 or len(dates) != 2:
            continue
        row = {"kind": kinds[0], "evidence": {}}
        for key, match in zip(("starts", "ends"), dates):
            row[key] = iso_date(match[1])
            offset, selected = 0, []
            for word in words:
                if offset < match.end() and offset + len(word[0]) > match.start():
                    selected.append(word)
                offset += len(word[0]) + 1
            if selected:
                row["evidence"][key] = {"page": page, "box": word_box(selected)}
        if row["starts"] and row["ends"] and row["starts"] <= row["ends"]:
            result.append(row)
    return result


def indexed_page(source, page, folder, total):
    lines = pdf_lines(source, page, page).get(page, []) if isinstance(source, Path) else []
    if sum(len(w[0]) for line in lines for w in line) < 45:
        scanned = image_lines(source, page, folder)
        existing = {" ".join(w[0] for w in line).casefold() for line in lines}
        lines += [line for line in scanned if " ".join(w[0] for w in line).casefold() not in existing]
    passages = []
    for line in lines:
        for start in range(0, len(line), 32):
            chunk = line[start:start+32]
            box = word_box(chunk)
            if box[2] and box[3]:
                passages.append({"text": " ".join(w[0] for w in chunk)[:700], "box": box})
    return {"page": page, "total": total, "lines": passages[:400], "truncated": len(passages) > 400}


def inspect(lines, index, method):
    text_lines, fields, anchors = [], {}, {}
    for words in lines:
        text = " ".join(w[0] for w in words)
        text_lines.append(text)
        for key, pattern in PATTERNS.items():
            if key in fields:
                continue
            match = re.search(pattern, text, re.I)
            if not match:
                continue
            raw = match[1].strip()
            value = raw
            if key in ("starts", "ends"):
                value = iso_date(raw)
            elif key == "number" and not re.search(r"\d", raw):
                continue
            elif key == "plate":
                value = re.sub(r"[ -]", "", raw.upper())
            elif key == "premium":
                value = raw.replace(",", "")
            if not value:
                continue
            start, end = match.span(1)
            position, boxes, scores = 0, [], []
            for word, bounds, score in words:
                if position < end and position + len(word) > start:
                    boxes.append(bounds)
                    if score is not None:
                        scores.append(score)
                position += len(word) + 1
            if boxes:
                l, t, r, b = [max(0, min(1, func(box[i] for box in boxes))) for i, func in
                               enumerate((min, min, max, max))]
                if r > l and b > t:
                    fields[key] = value
                    anchors[key] = {"page": index, "box": [round(n, 6) for n in (l, t, r-l, b-t)],
                                    "method": method, "confidence": round(min(scores)) if scores else None}
    return " ".join(text_lines), fields, anchors


def academic(text):
    return bool(re.search(ACADEMIC_TITLE, text, re.I) or sum(bool(re.search(p, text, re.I)) for p in SCHOOL) >= 2)


def classify(text, fields):
    policy = re.search(r"\bpolicy\s*(?:no\b|number|schedule|period|id\b)|certificate of insurance", text, re.I)
    detail = re.search(r"\bpremium\b|\bperiod of insurance\b|\b(?:third[ -]party|sum insured)\b", text, re.I)
    motor = re.search(MOTOR, text, re.I) or fields.get("plate")
    return bool(motor and re.search(INSURANCE, text, re.I) and (policy or detail)
                and (fields or (policy and detail)))


def process(raw, preview=None, index_page=None):
    if not raw or len(raw) > MAX_BYTES:
        raise DocumentError("Choose a document of up to 6 MiB.")
    with tempfile.TemporaryDirectory(prefix="motorlog-") as tmp:
        folder = Path(tmp)
        source, total = raw, 1
        if raw.startswith(b"%PDF-"):
            source = folder / "source.pdf"
            source.write_bytes(raw)
            total = page_count(source)
        elif not raw.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")):
            raise DocumentError("Choose a PDF, PNG or JPEG.")
        if index_page is not None:
            if not 1 <= index_page <= total:
                raise DocumentError("Page outside this certificate.")
            return indexed_page(source, index_page, folder, total)
        if preview is not None:
            if preview < 1 or preview > total:
                raise DocumentError("Page outside this certificate.")
            output = io.BytesIO()
            picture(source, preview, folder, 1450).save(output, "JPEG", quality=82)
            return output.getvalue()

        count = min(total, READ_PAGES)
        digital = pdf_lines(source, count) if isinstance(source, Path) else {}
        texts, fields, anchors, methods = [], {}, {}, set()
        periods = {}
        for page in range(1, count + 1):
            lines = digital.get(page, [])
            text, values, locations = inspect(lines, page, "PDF text")
            if text.strip():
                methods.add("PDF text")
            page_periods = cover_dates(lines, page)
            if academic(text):
                texts.append(text)
                break
            if len(text.strip()) < 45 or (page == 1 and not values and not classify(text, values)):
                try:
                    scanned_lines = image_lines(source, page, folder)
                    scanned = inspect(scanned_lines, page, "OCR")
                    page_periods += cover_dates(scanned_lines, page)
                    methods.add("OCR")
                    text += " " + scanned[0]
                    values = {**scanned[1], **values}
                    locations = {**scanned[2], **locations}
                except subprocess.TimeoutExpired:
                    if not text.strip() and page == 1:
                        raise DocumentError("Reading timed out. Upload a clear image of the motor policy summary.")
            texts.append(text)
            for row in page_periods:
                periods.setdefault(row["kind"], row)
            for key in values:
                if key not in fields:
                    fields[key], anchors[key] = values[key], locations[key]
        combined = " ".join(texts)
        if any(academic(text) for text in texts):
            message = "This looks like an academic marksheet. Upload the bike or motor insurance policy summary."
            eligible = False
        elif not classify(combined, fields):
            message = ("Motor insurance could not be identified. Upload a clear insurer-issued summary showing "
                       "the vehicle and policy number or premium.")
            eligible = False
        else:
            eligible = True
            message = "Check the extracted values against the certificate."
        return {"version": VERSION, "eligible": eligible, "state": "suggested" if eligible else "flagged",
                "method": " + ".join(sorted(methods)) or "Document reader", "methods": sorted(methods), "pageCount": total,
                "pagesRead": len(texts), "fields": fields if eligible else {}, "anchors": anchors if eligible else {},
                "message": message, "periods": list(periods.values()) if eligible else []}


if __name__ == "__main__":
    limit_resources()
    preview = int(sys.argv[2]) if len(sys.argv) == 3 and sys.argv[1] == "--preview" else None
    index_page = int(sys.argv[2]) if len(sys.argv) == 3 and sys.argv[1] == "--index-page" else None
    try:
        result = process(sys.stdin.buffer.read(MAX_BYTES + 1), preview, index_page)
        if preview is None:
            print(json.dumps(result))
        else:
            sys.stdout.buffer.write(result)
    except FileNotFoundError:
        if preview is not None:
            sys.exit(2)
        print(json.dumps({"service": True, "error": "The certificate reader is unavailable."}))
    except (DocumentError, Image.DecompressionBombError, Image.DecompressionBombWarning,
            UnidentifiedImageError, subprocess.TimeoutExpired, OSError, ValueError) as exc:
        if preview is not None:
            sys.exit(1)
        message = str(exc) if isinstance(exc, DocumentError) else "This file could not be read. Upload a clear policy summary."
        print(json.dumps({"error": message}))
